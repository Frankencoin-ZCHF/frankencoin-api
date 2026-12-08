import { Injectable, Logger } from '@nestjs/common';
import { PositionsService } from 'modules/positions/positions.service';
import { PricesService } from 'modules/prices/prices.service';
import {
	ApiEcosystemCollateralList,
	ApiEcosystemCollateralListArray,
	ApiEcosystemCollateralPositions,
	ApiEcosystemCollateralPositionsDetails,
	ApiEcosystemCollateralStats,
	ApiEcosystemCollateralStatsItem,
} from './ecosystem.collateral.types';
import { PositionQuery } from 'modules/positions/positions.types';
import { Address, formatUnits, getAddress } from 'viem';
import { normalizeAddress } from 'utils/format';
import { FIVEDAYS_MS } from 'utils/const-helper';
import { ERC20Info, PriceQueryCurrencies } from 'modules/prices/prices.types';
import { EcosystemStablecoinBridgeService } from './ecosystem.stablecoin-bridge.service';

@Injectable()
export class EcosystemCollateralService {
	private readonly logger = new Logger(this.constructor.name);

	constructor(
		private readonly positionsService: PositionsService,
		private readonly pricesService: PricesService,
		private readonly stablecoinBridge: EcosystemStablecoinBridgeService
	) {}

	getCollateralList(): ApiEcosystemCollateralListArray {
		const c = this.pricesService.getCollateral();
		return {
			num: Object.keys(c).length,
			list: Object.values(c) as ERC20Info[],
		};
	}

	getCollateralMapping(): ApiEcosystemCollateralList {
		const c = this.pricesService.getCollateral();
		return {
			num: Object.keys(c).length,
			addresses: Object.keys(c) as Address[],
			map: c,
		};
	}

	getCollateralPositions(): ApiEcosystemCollateralPositions {
		const positions = Object.values(this.positionsService.getPositionsList().list);
		const collaterals = this.pricesService.getCollateral();
		const collateralPositions: ApiEcosystemCollateralPositions = {};

		for (const c of Object.values(collaterals)) {
			const matchedPositions = positions.filter((p: PositionQuery) => p.collateral === c.address);
			const addresses: Address[] = matchedPositions.map((p: PositionQuery) => p.position);
			collateralPositions[normalizeAddress(c.address)] = {
				...c,
				num: addresses.length,
				addresses: addresses,
			};
		}

		return collateralPositions;
	}

	getCollateralPositionsDetails(): ApiEcosystemCollateralPositionsDetails {
		const positions = Object.values(this.positionsService.getPositionsOpen().map);
		const collaterals = this.pricesService.getCollateral();
		const collateralPositions: ApiEcosystemCollateralPositionsDetails = {};

		for (const c of Object.values(collaterals)) {
			const matchedPositions = positions.filter((p: PositionQuery) => p.collateral === c.address);
			const addresses: Address[] = matchedPositions.map((p: PositionQuery) => p.position);
			collateralPositions[normalizeAddress(c.address)] = {
				...c,
				num: addresses.length,
				addresses: addresses,
				positions: matchedPositions,
			};
		}

		return collateralPositions;
	}

	getCollateralStats(): ApiEcosystemCollateralStats {
		const collateralPositionsDetails = this.getCollateralPositionsDetails();
		const prices = this.pricesService.getPricesMapping();

		const zchfAddress = this.pricesService.getMint()?.address;
		if (!zchfAddress) return null;
		const zchfPrice = prices[normalizeAddress(zchfAddress)]?.price?.usd as number;
		if (!zchfPrice) return null;

		const ecosystemTotalValueLocked: PriceQueryCurrencies = {};
		const map: { [key: Address]: ApiEcosystemCollateralStatsItem } = {};

		// Pre-compute totalLimit per collateral in one pass over all positions
		const nowSec = Date.now() / 1000;
		const totalLimitByCollateral: Record<string, bigint> = {};
		for (const p of this.positionsService.getPositionsList().list) {
			if (!p.isOriginal || p.expiration <= nowSec) continue;
			const key = normalizeAddress(p.collateral);
			totalLimitByCollateral[key] = (totalLimitByCollateral[key] ?? 0n) + BigInt(p.limitForClones);
		}

		for (const c of Object.values(collateralPositionsDetails)) {
			const price = prices[normalizeAddress(c.address)]?.price?.usd as number;
			if (!price) continue;

			// Single pass over positions — replaces 7 separate filter/reduce calls
			const nowMs = Date.now();
			let open = 0,
				closed = 0,
				denied = 0,
				requested = 0,
				originals = 0,
				clones = 0;
			let totalMinted = 0n,
				totalBalance = 0n;
			for (const p of c.positions as PositionQuery[]) {
				if (p.closed) {
					closed++;
				} else if (p.denied) {
					denied++;
				} else {
					open++;
					totalMinted += BigInt(p.minted);
					if (p.start * 1000 + FIVEDAYS_MS > nowMs) requested++;
				}
				if (p.isOriginal) {
					originals++;
				} else {
					clones++;
				}
				totalBalance += BigInt(p.collateralBalance);
			}
			const total = c.positions.length;
			const totalLimit = totalLimitByCollateral[normalizeAddress(c.address)] ?? 0n;
			const totalBalanceNumUsd = parseInt(formatUnits(totalBalance, c.decimals)) * price;
			const totalValueLocked: PriceQueryCurrencies = {
				usd: totalBalanceNumUsd,
				chf: totalBalanceNumUsd / zchfPrice,
			};

			// upsert ecosystemTotalValueLocked usd
			if (!ecosystemTotalValueLocked.usd) {
				ecosystemTotalValueLocked.usd = totalValueLocked.usd;
			} else {
				ecosystemTotalValueLocked.usd += totalValueLocked.usd;
			}

			// upsert ecosystemTotalValueLocked chf
			if (!ecosystemTotalValueLocked.chf) {
				ecosystemTotalValueLocked.chf = totalValueLocked.chf;
			} else {
				ecosystemTotalValueLocked.chf += totalValueLocked.chf;
			}

			// upsert map
			map[normalizeAddress(c.address)] = {
				chainId: c.chainId,
				address: c.address,
				name: c.name,
				symbol: c.symbol,
				decimals: c.decimals,
				positions: {
					total,
					open,
					requested,
					closed,
					denied,
					originals,
					clones,
				},
				totalMinted: parseInt(formatUnits(totalMinted, 18)),
				totalLimit: parseInt(formatUnits(totalLimit, 18)),
				totalBalanceRaw: totalBalance.toString(),
				totalValueLocked,
				price: {
					usd: price,
					chf: Math.round((price / zchfPrice) * 100) / 100,
				},
			};
		}

		// Add the stablecoin bridges to the collateral of their source coin, which is valued at 1 CHF
		for (const b of this.stablecoinBridge.getList().list) {
			if (BigInt(b.limit) === 0n) continue;

			const key = normalizeAddress(b.token);
			const balance = parseInt(formatUnits(BigInt(b.balance), b.decimals));
			const tvl: PriceQueryCurrencies = { usd: balance * zchfPrice, chf: balance };

			ecosystemTotalValueLocked.usd = (ecosystemTotalValueLocked.usd ?? 0) + tvl.usd;
			ecosystemTotalValueLocked.chf = (ecosystemTotalValueLocked.chf ?? 0) + tvl.chf;

			// the entry exists already if the coin also backs positions or has another bridge
			const item = (map[key] ??= {
				chainId: b.chainId,
				address: getAddress(b.token),
				name: b.name,
				symbol: b.symbol,
				decimals: b.decimals,
				positions: { total: 0, open: 0, requested: 0, closed: 0, denied: 0, originals: 0, clones: 0 },
				totalMinted: 0,
				totalLimit: 0,
				totalBalanceRaw: '0',
				totalValueLocked: { usd: 0, chf: 0 },
				price: { usd: zchfPrice, chf: 1 },
			});

			// a bridge counts as one open original position
			item.positions.total += 1;
			item.positions.open += 1;
			item.positions.originals += 1;
			item.totalMinted += parseInt(formatUnits(BigInt(b.minted), 18));
			item.totalLimit += parseInt(formatUnits(BigInt(b.limit), 18));
			item.totalBalanceRaw = (BigInt(item.totalBalanceRaw) + BigInt(b.balance)).toString();
			item.totalValueLocked.usd += tvl.usd;
			item.totalValueLocked.chf += tvl.chf;
		}

		const allAddresses = Object.keys(map) as Address[];
		return {
			num: allAddresses.length,
			addresses: allAddresses,
			totalValueLocked: ecosystemTotalValueLocked,
			map,
		};
	}
}
