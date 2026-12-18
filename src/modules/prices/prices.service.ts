import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import {
	ApiOwnerValueLocked,
	ApiPriceERC20,
	ApiPriceERC20Mapping,
	ApiPriceListing,
	ApiPriceMapping,
	ApiPriceMarketChart,
	ERC20Info,
	ERC20InfoObjectArray,
	PriceMarketChartEntry,
	PriceMarketChartObject,
	PriceQueryCurrencies,
	PriceQueryObjectArray,
	PriceSource,
} from './prices.types';
import { PositionsService } from 'modules/positions/positions.service';
import { lastUpdateOfYear } from 'modules/positions/positions.views';
import { COINGECKO_CLIENT, CONFIG } from 'app.config';
import { Address, parseUnits } from 'viem';
import { EcosystemFpsService } from 'modules/ecosystem/ecosystem.fps.service';
import { ADDRESS, ChainMain, SupportedChain } from '@frankencoin/zchf';
import { PrismaService } from 'core/database/prisma.service';
import { IndexerStore } from 'core/indexer/indexer.store';
import { mainnet } from 'viem/chains';
import { getEndOfYearPrice } from './yearly.service';
import { PriceHistoryQueryObjectArray } from '../../../exports';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { ContractBlacklist, ContractWhitelist } from './prices.mgm';
import { getChain } from 'utils/func-helper';
import { normalizeAddress } from 'utils/format';

const UPDATE_MS = 60_000;

interface IHistoryService {
	getHistory(): PriceHistoryQueryObjectArray;
}

@Injectable()
export class PricesService implements OnModuleInit {
	private readonly logger = new Logger(this.constructor.name);

	private fetchedPrices: PriceQueryObjectArray = {};
	private fetchedMarketChart: PriceMarketChartObject = {
		frankencoin: { prices: [], market_caps: [], total_volumes: [] },
		'frankencoin-shares': { prices: [], market_caps: [], total_volumes: [] },
	};
	private historyService: IHistoryService | null = null;
	private restored: Promise<void>;
	private updating = false;
	private updatedOnce = false;

	registerHistoryService(service: IHistoryService) {
		this.historyService = service;
	}

	constructor(
		private readonly prisma: PrismaService,
		private readonly positionsService: PositionsService,
		private readonly fps: EcosystemFpsService,
		private readonly store: IndexerStore
	) {}

	onModuleInit() {
		this.restored = this.readBackupPriceQuery();
		void this.updateMarketChart();
		// fetch prices as soon as the collaterals are known, later the interval does it
		this.store.onChange(() => {
			if (!this.updatedOnce) void this.updatePrices();
		});
	}

	async readBackupPriceQuery() {
		this.logger.log('Reading backup PriceQueryObject from database');

		const data = (await this.prisma.safeExecute(() => this.prisma.priceCache.findMany())) as any[];

		if (data?.length > 0) {
			const prices: PriceQueryObjectArray = {};
			for (const entry of data) {
				if (ContractBlacklist.includes(entry.address)) {
					await this.prisma.priceCache.delete({ where: { address: entry.address } });
					continue;
				}
				const address = normalizeAddress(entry.address);
				prices[address] = { ...(entry.data as any), address };
			}
			this.fetchedPrices = { ...prices };
			this.logger.log(`PriceQueryObject state restored from database (${Object.keys(prices).length} entries)`);
		} else {
			this.logger.warn('No cached price data found in database');
		}
	}

	async writeBackupPriceQuery() {
		await this.prisma.safeExecute(async () => {
			const allEntries = Object.entries(this.fetchedPrices);
			for (const [address, data] of allEntries) {
				await this.prisma.priceCache.upsert({
					where: { address },
					create: { address, data },
					update: { data },
				});
			}
			this.logger.log(`PriceQueryObject backup stored in database (${allEntries.length} entries)`);
		});
	}

	getPrices(): ApiPriceListing {
		return Object.values(this.fetchedPrices);
	}

	getPricesMapping(): ApiPriceMapping {
		return this.fetchedPrices;
	}

	getMint(): ApiPriceERC20 {
		return {
			chainId: ChainMain.mainnet.id,
			address: normalizeAddress(ADDRESS[mainnet.id].frankencoin),
			name: 'Frankencoin',
			symbol: 'ZCHF',
			decimals: 18,
		};
	}

	getFps(): ApiPriceERC20 {
		return {
			chainId: ChainMain.mainnet.id,
			address: normalizeAddress(ADDRESS[mainnet.id].equity),
			name: 'Frankencoin Pool Share',
			symbol: 'FPS',
			decimals: 18,
		};
	}

	/** Collaterals of open positions and the whitelisted tokens, keyed by address */
	getCollateral(): ApiPriceERC20Mapping {
		const c: ERC20InfoObjectArray = {};

		for (const p of this.positionsService.getOpenPositions()) {
			if (ContractBlacklist.includes(p.collateral)) continue;
			c[p.collateral] = {
				chainId: p.chainId as ERC20Info['chainId'],
				address: p.collateral,
				name: p.collateralName,
				symbol: p.collateralSymbol,
				decimals: p.collateralDecimals,
			};
		}

		for (const i of ContractWhitelist) {
			const address = normalizeAddress(i.address);
			c[address] = { ...i, address };
		}

		return c;
	}

	getMarketChart(): ApiPriceMarketChart {
		return this.fetchedMarketChart;
	}

	async fetchMarketChartCoingecko(): Promise<Partial<PriceMarketChartObject>> {
		const coins = ['frankencoin', 'frankencoin-shares'] as const;
		const results = await Promise.all(
			coins.map(async (coin) => {
				try {
					const url = `/api/v3/coins/${coin}/market_chart?vs_currency=chf&days=90`;
					const data = await (await COINGECKO_CLIENT(url)).json();
					if (data.status) {
						this.logger.debug(data.status?.error_message || `Error fetching market chart for ${coin} from coingecko`);
						return null;
					}
					return data as PriceMarketChartEntry;
				} catch (error) {
					this.logger.debug(`Error fetching market chart for ${coin} from coingecko: ${error}`);
					return null;
				}
			})
		);
		const chart: Partial<PriceMarketChartObject> = {};
		coins.forEach((coin, i) => {
			const entry = results[i];
			if (entry) chart[coin] = entry;
		});
		return chart;
	}

	async fetchPriceTheGraph(erc: ERC20Info): Promise<PriceQueryCurrencies | null> {
		const url = `https://gateway.thegraph.com/api/subgraphs/id/6PRcMNb9RCczH7aAnWvbw7pHgPWmziVsYjwgUFBeE3mR`;
		const query = `{
			token(id: "${normalizeAddress(erc.address)}") {
				priceUSD
				priceCHF
			}
		}`;

		try {
			const response = await fetch(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${CONFIG.theGraphKey}`,
				},
				body: JSON.stringify({ query }),
			});

			const data = await response.json();

			// Handle indexer errors gracefully
			if (data?.errors) {
				const errorMsg = data.errors[0]?.message || 'Unknown error';
				if (errorMsg.includes('bad indexers') || errorMsg.includes('Unavailable')) {
					this.logger.warn(`The Graph indexer unavailable for ${erc.symbol}, skipping...`);
				} else {
					this.logger.debug(`The Graph error for ${erc.symbol}: ${errorMsg}`);
				}
				return null;
			}

			const token = data?.data?.token;
			if (!token?.priceUSD) return null;

			const usd = parseFloat(token.priceUSD);
			const chf = parseFloat(token.priceCHF);
			return chf > 0 ? { usd, chf } : { usd };
		} catch (error) {
			this.logger.error(`Error fetching price from The Graph: ${error}`);
			return null;
		}
	}

	async fetchPriceDefillama(erc: ERC20Info): Promise<PriceQueryCurrencies | null> {
		const chain = getChain(erc.chainId) as SupportedChain;
		const chainName = chain.id === mainnet.id ? 'ethereum' : chain.name;
		const url = `https://coins.llama.fi/prices/current/${chainName}:${normalizeAddress(erc.address)}`;

		try {
			const response = await fetch(url);
			const data = await response.json();
			const coin = data?.coins?.[`${chainName}:${normalizeAddress(erc.address)}`];
			if (!coin?.price) return null;

			return { usd: Number(coin.price) };
		} catch (error) {
			this.logger.error(`Error fetching price from DefiLlama: ${error}`);
			return null;
		}
	}

	async fetchPriceCoingecko(erc: ERC20Info): Promise<PriceQueryCurrencies | null> {
		const url = `/api/v3/simple/token_price/ethereum?contract_addresses=${erc.address}&vs_currencies=usd`;

		// ignore tokens
		switch (normalizeAddress(erc.address)) {
			case normalizeAddress('0x553C7f9C780316FC1D34b8e14ac2465Ab22a090B'): // REALU
			case normalizeAddress('0x2E880962A9609aA3eab4DEF919FE9E917E99073B'): // BOSS
			case normalizeAddress('0x8747a3114Ef7f0eEBd3eB337F745E31dBF81a952'): // DQTS
			case normalizeAddress('0x343324F53CBEEE3Ee6d171f2a20F005964C98047'): // LENDS
				return null;
		}

		try {
			const data = await (await COINGECKO_CLIENT(url)).json();
			if (data.status) {
				this.logger.debug(data.status?.error_message || 'Error fetching price from CoinGecko');
				return null;
			}

			const priceData = Object.values(data)[0] as { usd?: number } | undefined;
			if (!priceData?.usd || priceData.usd === 0) return null;

			return { usd: priceData.usd };
		} catch (error) {
			this.logger.error(`Error fetching price from CoinGecko: ${error}`);
			return null;
		}
	}

	async fetchPriceSwissgrams(): Promise<PriceQueryCurrencies | null> {
		try {
			const response = await fetch('https://api.swissgrams.com/api/v1/sgg');
			const data = await response.json();
			const usd = Number(data?.USD?.price);
			if (!data?.success || !usd) return null;

			return { usd };
		} catch (error) {
			this.logger.error(`Error fetching price from Swissgrams: ${error}`);
			return null;
		}
	}

	async fetchPriceSources(erc: ERC20Info): Promise<{ price: PriceQueryCurrencies; source: PriceSource } | null> {
		// Priority 1: Custom overwrite (e.g., Frankencoin Pool Share)
		if (normalizeAddress(erc.address) === normalizeAddress(ADDRESS[mainnet.id].equity)) {
			const priceInChf = this.fps.getEcosystemFpsInfo()?.token?.price;
			const zchfAddress = normalizeAddress(ADDRESS[mainnet.id].frankencoin);
			const zchfPrice: number = this.fetchedPrices[zchfAddress]?.price?.usd;
			if (!zchfPrice || !priceInChf) return null;
			return { price: { usd: priceInChf * zchfPrice }, source: 'custom' };
		} else if (normalizeAddress(erc.address) === normalizeAddress('0x2Bd214946806DbEE88Dd3b44b26A21759723d8A2')) {
			// Priority 1: Custom overwrite for SGG (Swissgrams gold token)
			const sggPrice = await this.fetchPriceSwissgrams();
			if (sggPrice) return { price: sggPrice, source: 'custom' };
			return null;
		} else if (normalizeAddress(erc.address) === normalizeAddress('0xC174B12B3195D9887e8dA7aA886EC11c13101060')) {
			// Priority 1: Custom overwrite for wXAUH (Wrapped Herculis Gold Coin), 1 wXAUH = 1 XAUH
			return this.fetchPriceSources({
				...erc,
				address: '0xa9b17f572341219703Bc951725Bdb3CA756B1A65',
				name: 'Herculis Gold Coin',
				symbol: 'XAUH',
			});
		}

		// Priority: DeFiLlama
		const defillamaPrice = await this.fetchPriceDefillama(erc);
		if (defillamaPrice) return { price: defillamaPrice, source: 'defillama' };

		// Priority: The Graph
		const thegraphPrice = await this.fetchPriceTheGraph(erc);
		if (thegraphPrice) return { price: thegraphPrice, source: 'thegraph' };

		// Priority: CoinGecko
		const coingeckoPrice = await this.fetchPriceCoingecko(erc);
		if (coingeckoPrice) return { price: coingeckoPrice, source: 'coingecko' };

		// No price found from any source
		return null;
	}

	/** Market value in CHF of the collateral an owner had at the end of each year, current year at today's price */
	getOwnerValueLocked(owner: Address): ApiOwnerValueLocked {
		const currentYear = new Date().getUTCFullYear();

		return this.positionsService.getOwnerHistory(owner).map(({ year, positions }) => {
			let value = 0n;
			for (const { chainId, position } of positions) {
				const update = lastUpdateOfYear(this.positionsService.getPositionMintingUpdates(chainId, position), year);
				if (!update || BigInt(update.size) === 0n) continue;

				let price: bigint;
				if (year === currentYear) {
					// blacklisted collaterals are never priced
					if (ContractBlacklist.includes(update.collateral)) continue;
					const chf = this.fetchedPrices[update.collateral]?.price?.chf;
					if (chf === undefined) throw new ServiceUnavailableException(`no price for ${update.collateralSymbol} yet`);
					price = parseUnits(String(chf), 18);
				} else {
					price = getEndOfYearPrice({ year, contract: update.collateral, history: this.historyService?.getHistory() });
				}

				value += (BigInt(update.size) * price) / 10n ** BigInt(update.collateralDecimals);
			}

			return { year, value: value.toString() };
		});
	}

	@Interval(UPDATE_MS)
	async updatePrices() {
		if (this.updating || !this.positionsService.isLoaded()) return;
		this.updating = true;
		try {
			await this.restored;
			await this.fetchPrices();
			this.updatedOnce = true;
		} catch (error) {
			this.logger.error(`Updating prices failed: ${error?.message ?? error}`);
		} finally {
			this.updating = false;
		}
	}

	private async fetchPrices() {
		this.logger.debug('Updating Prices');

		const fps = this.getFps();
		const m = this.getMint();
		const c = Object.values(this.getCollateral());
		const a = [fps, m, ...c];

		const pricesQuery: PriceQueryObjectArray = {};
		let pricesQueryNewCount: number = 0;
		let pricesQueryNewCountFailed: number = 0;
		let pricesQueryUpdateCount: number = 0;
		let pricesQueryUpdateCountFailed: number = 0;

		for (const erc of a) {
			const addr = normalizeAddress(erc.address);
			const oldEntry = this.fetchedPrices[addr];

			if (!oldEntry) {
				pricesQueryNewCount += 1;
				this.logger.debug(`Price for ${erc.name} not available, trying to fetch`);
				const result = await this.fetchPriceSources(erc);
				if (result == null) pricesQueryNewCountFailed += 1;

				pricesQuery[addr] = {
					...erc,
					source: result?.source || null,
					timestamp: result === null ? 0 : Date.now(),
					price: result === null ? { usd: 0, chf: 0 } : result.price,
				};
			} else if (oldEntry.timestamp + 300_000 < Date.now()) {
				// needs to update => try to fetch
				pricesQueryUpdateCount += 1;
				this.logger.debug(`Price for ${erc.name} out of date, trying to fetch`);
				const result = await this.fetchPriceSources(erc);

				if (result == null) {
					pricesQueryUpdateCountFailed += 1;
				} else {
					pricesQuery[addr] = {
						...erc,
						...oldEntry,
						source: result.source,
						timestamp: Date.now(),
						price: { ...oldEntry.price, ...result.price },
					};
				}
			}
		}

		const updatesCnt = pricesQueryNewCount + pricesQueryUpdateCount;
		const fromNewStr = `from new ${pricesQueryNewCount - pricesQueryNewCountFailed} / ${pricesQueryNewCount}`;
		const fromUpdateStr = `from update ${pricesQueryUpdateCount - pricesQueryUpdateCountFailed} / ${pricesQueryUpdateCount}`;

		if (updatesCnt > 0) this.logger.log(`Prices merging, ${fromNewStr}, ${fromUpdateStr}`);
		this.fetchedPrices = { ...this.fetchedPrices, ...pricesQuery };

		Object.values(this.fetchedPrices).forEach((i) => {
			if (ContractBlacklist.includes(normalizeAddress(i.address))) {
				delete this.fetchedPrices[normalizeAddress(i.address)];
			}
		});

		if (pricesQueryUpdateCount > pricesQueryUpdateCountFailed || pricesQueryNewCount > pricesQueryNewCountFailed) {
			this.writeBackupPriceQuery();
		}

		// make chf conversion available
		const frankencoin = normalizeAddress(ADDRESS[mainnet.id].frankencoin);
		const zchfPrice = this.fetchedPrices[frankencoin]?.price?.usd;
		for (const addr of Object.keys(this.fetchedPrices)) {
			// break out if zchf price is not available
			if (!zchfPrice) break;

			// static conversion for CHFAU, since no price feeds are available
			if (normalizeAddress(addr) == normalizeAddress(ADDRESS[mainnet.id].chfauToken)) {
				this.fetchedPrices[addr].price = {
					chf: 1,
					usd: zchfPrice,
				};
				continue;
			}

			// calculate chf value for erc token
			if (this.fetchedPrices[addr]?.timestamp > 0) {
				const priceUsd = this.fetchedPrices[addr].price.usd;
				if (priceUsd == undefined) continue;
				const priceChf = Math.floor((priceUsd / zchfPrice) * 10000) / 10000;
				this.fetchedPrices[addr].price.chf = addr === frankencoin ? 1 : priceChf;
			}
		}
	}

	@Cron(CronExpression.EVERY_10_MINUTES)
	async updateMarketChart() {
		this.logger.debug('Updating Market Chart');

		const data = await this.fetchMarketChartCoingecko();
		// coins that failed to fetch keep their previously cached data
		this.fetchedMarketChart = { ...this.fetchedMarketChart, ...data };
	}
}
