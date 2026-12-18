import { Injectable, Logger } from '@nestjs/common';
import { PositionsService } from 'modules/positions/positions.service';
import { PricesService } from 'modules/prices/prices.service';
import { ApiEcosystemCollateralList, ApiEcosystemCollateralStats, ApiEcosystemCollateralStatsItem } from './ecosystem.collateral.types';
import { Address, formatUnits } from 'viem';
import { normalizeAddress } from 'utils/format';
import { FIVEDAYS_MS } from 'utils/const-helper';
import { PriceQueryCurrencies } from 'modules/prices/prices.types';
import { EcosystemStablecoinBridgeService } from './ecosystem.stablecoin-bridge.service';

@Injectable()
export class EcosystemCollateralService {
	private readonly logger = new Logger(this.constructor.name);

	constructor(
		private readonly positionsService: PositionsService,
		private readonly pricesService: PricesService,
		private readonly stablecoinBridge: EcosystemStablecoinBridgeService
	) {}

	getCollateralList(): ApiEcosystemCollateralList {
		const positions = this.positionsService.getPositions();

		return Object.values(this.pricesService.getCollateral()).map((c) => ({
			...c,
			positions: positions.filter((p) => p.collateral === c.address).map((p) => p.position),
		}));
	}

	/** null while an input is missing */
	getCollateralStats(): ApiEcosystemCollateralStats | null {
		try {
			return this.computeStats();
		} catch (error) {
			this.logger.debug(`Collateral stats not available: ${error?.message ?? error}`);
			return null;
		}
	}

	private computeStats(): ApiEcosystemCollateralStats | null {
		const prices = this.pricesService.getPricesMapping();
		const zchfPrice = prices[this.pricesService.getMint().address]?.price?.usd;
		if (!zchfPrice) return null;

		const ecosystemTotalValueLocked: PriceQueryCurrencies = { usd: 0, chf: 0 };
		const map: { [key: Address]: ApiEcosystemCollateralStatsItem } = {};
		const open = this.positionsService.getOpenPositions();

		// limits of the originals that have not expired
		const now = Date.now();
		const totalLimitByCollateral: Record<string, bigint> = {};
		for (const p of this.positionsService.getPositions()) {
			if (!p.isOriginal || p.closed || p.denied || p.expiration * 1000 <= now) continue;
			totalLimitByCollateral[p.collateral] = (totalLimitByCollateral[p.collateral] ?? 0n) + BigInt(p.limitForClones);
		}

		for (const c of Object.values(this.pricesService.getCollateral())) {
			const price = prices[c.address]?.price?.usd;
			if (!price) continue;

			let count = 0,
				requested = 0,
				originals = 0,
				clones = 0;
			let totalMinted = 0n,
				totalBalance = 0n;
			for (const p of open) {
				if (p.collateral !== c.address) continue;
				count++;
				totalMinted += BigInt(p.minted);
				totalBalance += BigInt(p.collateralBalance);
				if (p.start * 1000 + FIVEDAYS_MS > now) requested++;
				if (p.isOriginal) originals++;
				else clones++;
			}

			const totalLimit = totalLimitByCollateral[c.address] ?? 0n;
			const totalBalanceNumUsd = Number(formatUnits(totalBalance, c.decimals)) * price;
			const totalValueLocked: PriceQueryCurrencies = {
				usd: totalBalanceNumUsd,
				chf: totalBalanceNumUsd / zchfPrice,
			};

			ecosystemTotalValueLocked.usd += totalValueLocked.usd;
			ecosystemTotalValueLocked.chf += totalValueLocked.chf;

			map[c.address] = {
				...c,
				positions: { open: count, requested, originals, clones },
				totalMinted: Number(formatUnits(totalMinted, 18)),
				totalLimit: Number(formatUnits(totalLimit, 18)),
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
			const balance = Number(formatUnits(BigInt(b.balance), b.decimals));
			const tvl: PriceQueryCurrencies = { usd: balance * zchfPrice, chf: balance };

			ecosystemTotalValueLocked.usd += tvl.usd;
			ecosystemTotalValueLocked.chf += tvl.chf;

			// the entry exists already if the coin also backs positions or has another bridge
			const item = (map[key] ??= {
				chainId: b.chainId,
				address: key,
				name: b.name,
				symbol: b.symbol,
				decimals: b.decimals,
				positions: { open: 0, requested: 0, originals: 0, clones: 0 },
				totalMinted: 0,
				totalLimit: 0,
				totalBalanceRaw: '0',
				totalValueLocked: { usd: 0, chf: 0 },
				price: { usd: zchfPrice, chf: 1 },
			});

			// a bridge counts as one open original position
			item.positions.open += 1;
			item.positions.originals += 1;
			item.totalMinted += Number(formatUnits(BigInt(b.minted), 18));
			item.totalLimit += Number(formatUnits(BigInt(b.limit), 18));
			item.totalBalanceRaw = (BigInt(item.totalBalanceRaw) + BigInt(b.balance)).toString();
			item.totalValueLocked.usd += tvl.usd;
			item.totalValueLocked.chf += tvl.chf;
		}

		return {
			totalValueLocked: ecosystemTotalValueLocked,
			collaterals: Object.values(map),
		};
	}
}
