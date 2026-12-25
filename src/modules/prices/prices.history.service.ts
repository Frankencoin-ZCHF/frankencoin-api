import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ContractBlacklist } from './prices.mgm';
import { HistoricalPriceSource } from './prices.historical.source';
import { collateralRatios, collateralsByDay, DailyPrices, DAY_MS, daysBetween, lastKnown, sortedByDay } from './prices.history.math';
import { PricesService } from './prices.service';
import { ERC20Info, PriceHistoryRatio, PriceQueryObjectArray } from './prices.types';
import { PriceHistoryQueryObjectArray } from '../../../exports';
import { CacheDatabase } from 'core/database/cache.database';
import { IndexerStore } from 'core/indexer/indexer.store';
import { ReplicatedTable } from 'core/indexer/indexer.datasets';
import { ADDRESS, ChainId } from '@frankencoin/zchf';
import { Address } from 'viem';
import { mainnet } from 'viem/chains';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PositionsService } from 'modules/positions/positions.service';
import { AmplifierService } from 'modules/amplifier/amplifier.service';
import { EcosystemFrankencoinService } from 'modules/ecosystem/ecosystem.frankencoin.service';
import { formatFloat, normalizeAddress, timestampStartOfDay } from 'utils/format';
import { EcosystemFpsService } from 'modules/ecosystem/ecosystem.fps.service';
import { EcosystemStablecoinBridgeService } from 'modules/ecosystem/ecosystem.stablecoin-bridge.service';

/** The first day with prices */
const HISTORY_START = Date.UTC(2025, 8, 29);
/** A missing price is replaced with the last known one for this many days */
const CARRY_FORWARD_DAYS = 7;

/** What the past ratios are computed from */
const RATIO_TABLES: ReplicatedTable[] = [
	'positions',
	'mintingUpdates',
	'tokens',
	'tokenSupplyDailys',
	'ecosystemDailys',
	'stablecoinBridgeHistorys',
	'amplifierStatuss',
	'amplifierPositions',
	'amplifierActivitys',
];

/**
 * Daily prices and collateral ratios. The database is a cache: days it does not have are filled from the historical
 * price sources, and the ratios of all past days are computed from these prices and the indexer.
 */
@Injectable()
export class PricesHistoryService implements OnModuleInit {
	private readonly logger = new Logger(this.constructor.name);
	private restored: Promise<unknown> = Promise.resolve();
	private fetchedHistory: PriceHistoryQueryObjectArray = {};
	/** the day of the last complete rebuild, 0: not done yet or a source failed */
	private rebuiltOn = 0;
	private rebuilding = false;
	private fetchedHistoryRatio: PriceHistoryRatio = {
		timestamp: 0,
		collateralRatioByFreeFloat: {},
		collateralRatioBySupply: {},
	};

	constructor(
		private readonly prisma: CacheDatabase,
		private readonly prices: PricesService,
		private readonly positions: PositionsService,
		private readonly amplifier: AmplifierService,
		private readonly frankencoin: EcosystemFrankencoinService,
		private readonly equity: EcosystemFpsService,
		private readonly stablecoinBridge: EcosystemStablecoinBridgeService,
		private readonly store: IndexerStore,
		private readonly source: HistoricalPriceSource
	) {
		this.restored = Promise.all([this.readBackupHistoryQuery(), this.readBackupHistoryRatio()]);
	}

	onModuleInit() {
		this.prices.registerHistoryService(this);
		this.catchUp();
	}

	/**
	 * The hourly update would leave a restarted instance with the days since its last run for up to an hour:
	 * update once as soon as the stored history is restored and the prices are loaded.
	 */
	private catchUp() {
		const timer = setInterval(async () => {
			if (Object.keys(this.prices.getPricesMapping()).length === 0 || !this.store.isLoaded(...RATIO_TABLES)) return;
			clearInterval(timer);
			await this.restored;
			await this.updateHistory().catch((error) => this.logger.warn(`History catch-up failed: ${error?.message ?? error}`));
		}, 10_000);
		timer.unref();
	}

	async readBackupHistoryQuery() {
		if (!(await this.prisma.ready())) {
			this.logger.warn('No database, skipping price history restoration');
			return;
		}

		this.logger.log(`Reading backup price history from database`);

		try {
			// Read all price history rows
			const records = await this.prisma.priceHistory.findMany({
				orderBy: { timestamp: 'asc' },
			});

			if (records.length === 0) {
				this.logger.warn('No price history found in database');
				return;
			}

			// Transform from DB format to in-memory format
			// DB: { timestamp: xxx, prices: { address: price } }
			// Memory: { address: { history: { timestamp: price } } }
			const history: PriceHistoryQueryObjectArray = {};

			for (const record of records) {
				const timestamp = Number(record.timestamp);
				const prices = record.prices as { [address: string]: number };

				for (const [address, price] of Object.entries(prices)) {
					const addr = normalizeAddress(address);
					// tokens that are blacklisted are not tracked, even if an earlier run stored them
					if (ContractBlacklist.includes(addr)) continue;
					if (!history[addr]) {
						history[addr] = {
							address: addr,
							timestamp,
							price: { chf: price },
							history: {},
						} as any;
					}
					history[addr].history[timestamp] = price;
					history[addr].timestamp = Math.max(history[addr].timestamp, timestamp);
					history[addr].price.chf = price; // Keep latest price
				}
			}

			this.fetchedHistory = { ...this.fetchedHistory, ...history };
			this.logger.log(`Price history state restored from database (${records.length} timestamps)`);
		} catch (error) {
			this.logger.error('Failed to read price history from database', error);
		}
	}

	async readBackupHistoryRatio() {
		if (!(await this.prisma.ready())) {
			this.logger.warn('No database, skipping ratio history restoration');
			return;
		}

		this.logger.log(`Reading backup ratio history from database`);

		try {
			const records = await this.prisma.priceHistoryRatio.findMany({
				orderBy: { timestamp: 'asc' },
			});

			if (records.length === 0) {
				this.logger.warn('No ratio history found in database');
				return;
			}

			const collateralRatioByFreeFloat: { [timestamp: number]: number } = {};
			const collateralRatioBySupply: { [timestamp: number]: number } = {};
			let latestTimestamp = 0;

			for (const record of records) {
				const timestamp = Number(record.timestamp);
				collateralRatioByFreeFloat[timestamp] = record.collateralRatioByFreeFloat;
				collateralRatioBySupply[timestamp] = record.collateralRatioBySupply;
				latestTimestamp = Math.max(latestTimestamp, timestamp);
			}

			this.fetchedHistoryRatio = {
				timestamp: latestTimestamp,
				collateralRatioByFreeFloat,
				collateralRatioBySupply,
			};

			this.logger.log(`Ratio history state restored from database (${records.length} timestamps)`);
		} catch (error) {
			this.logger.error('Failed to read ratio history from database', error);
		}
	}

	async writeBackupHistoryQuery({ timestamp, mapping }: { timestamp: string; mapping: PriceHistoryQueryObjectArray }) {
		if (!(await this.prisma.ready())) {
			return;
		}

		try {
			const prices: { [address: string]: number } = {};
			for (const [address, entry] of Object.entries(mapping)) {
				const price = entry.history[timestamp];
				if (price !== undefined) prices[address] = price;
			}

			await this.prisma.priceHistory.upsert({
				where: { timestamp: BigInt(timestamp) },
				create: { timestamp: BigInt(timestamp), prices },
				update: { prices },
			});

			this.logger.log(`Price history backup stored to database (timestamp: ${timestamp}, ${Object.keys(prices).length} entries)`);
		} catch (error) {
			this.logger.error('Failed to write price history to database', error);
		}
	}

	async writeBackupHistoryRatio({
		timestamp,
		collateralRatioByFreeFloat,
		collateralRatioBySupply,
	}: {
		timestamp: string;
		collateralRatioByFreeFloat: number;
		collateralRatioBySupply: number;
	}) {
		if (!(await this.prisma.ready())) {
			return;
		}

		try {
			await this.prisma.priceHistoryRatio.upsert({
				where: { timestamp: BigInt(timestamp) },
				create: { timestamp: BigInt(timestamp), collateralRatioByFreeFloat, collateralRatioBySupply },
				update: { collateralRatioByFreeFloat, collateralRatioBySupply },
			});

			this.logger.log(`Ratio history backup stored to database (timestamp: ${timestamp})`);
		} catch (error) {
			this.logger.error('Failed to write ratio history to database', error);
		}
	}

	getHistory() {
		return this.fetchedHistory;
	}

	getHistoryByContract(contract: Address) {
		return this.fetchedHistory[normalizeAddress(contract)];
	}

	getRatio() {
		return this.fetchedHistoryRatio;
	}

	async fetchSources(prices: PriceQueryObjectArray, erc: ERC20Info): Promise<number | null> {
		const contract = normalizeAddress(erc.address);

		const data = prices[contract];
		if (data == undefined || data.timestamp == 0) {
			return null;
		}

		return data.price.chf;
	}

	@Cron(CronExpression.EVERY_HOUR)
	async updateHistory() {
		const timestamp = Number(timestampStartOfDay(Date.now()));
		await this.updateHistoryPrices({ timestamp });
		try {
			await this.updateHistoryRatio({ timestamp });
		} catch (error) {
			// an input is not loaded yet: a partial ratio must not be stored
			this.logger.warn(`Skipping ratio history: ${error?.message ?? error}`);
		}
		await this.rebuildPastDays(timestamp);
	}

	/** Once a day, and every hour as long as a source fails */
	private async rebuildPastDays(today: number) {
		if (this.rebuilding || this.rebuiltOn === today || !this.store.isLoaded(...RATIO_TABLES)) return;
		this.rebuilding = true;
		try {
			const complete = await this.fillMissingPrices(today);
			await this.rebuildRatios(today);
			if (complete) this.rebuiltOn = today;
		} catch (error) {
			this.logger.warn(`Rebuilding the price history failed, next try in an hour: ${error?.message ?? error}`);
		} finally {
			this.rebuilding = false;
		}
	}

	/** Prices that are stored are never replaced. False if a source failed. */
	private async fillMissingPrices(today: number): Promise<boolean> {
		const missing = this.missingPrices(today);
		if (missing.size === 0) return true;

		const added = new Map<number, Record<string, number>>();
		let complete = true;
		let carried = 0;
		let unknown = 0;

		for (const [token, days] of missing) {
			let prices: Record<number, number> = {};
			try {
				prices = await this.source.getPrices(token, days);
			} catch (error) {
				// try again later instead of replacing the prices with older ones
				this.logger.warn(`No historical prices for ${token}: ${error?.message ?? error}`);
				complete = false;
				continue;
			}

			const known = { ...this.fetchedHistory[token as Address]?.history, ...prices };
			for (const day of days) {
				const price = known[day] ?? lastKnown(known, day, CARRY_FORWARD_DAYS);
				if (price === undefined) {
					unknown++;
					continue;
				}
				if (known[day] === undefined) carried++;
				added.set(day, { ...added.get(day), [token]: price });
			}
		}

		for (const [day, prices] of added) {
			for (const [token, price] of Object.entries(prices)) this.addPastPrice(token as Address, day, price);
			await this.storePastPrices(day, prices);
		}
		for (const token of missing.keys()) {
			const entry = this.fetchedHistory[token as Address];
			if (entry) this.fetchedHistory[token as Address] = { ...entry, history: sortedByDay(entry.history) };
		}
		this.logger.log(`Price history: filled ${added.size} days, ${carried} prices carried forward, ${unknown} not available`);
		return complete;
	}

	/** Days without a price by token: of what backed ZCHF on that day, and of tracked tokens since they are in use */
	private missingPrices(today: number): Map<string, number[]> {
		const updates = this.store.rows('mintingUpdates');
		const days = daysBetween(HISTORY_START, today);
		const collaterals = collateralsByDay(updates, days);
		const tracked = Object.keys(this.prices.getPricesMapping());

		// a collateral is tracked from its first position on, all other tokens from the start
		const firstUsed: Record<string, number> = {};
		for (const p of this.store.rows('positions')) {
			firstUsed[p.collateral] = Math.min(firstUsed[p.collateral] ?? Infinity, Number(p.created) * 1000);
		}

		const missing = new Map<string, number[]>();
		for (const day of days) {
			const needed = new Set([...collaterals.get(day), ...tracked.filter((token) => (firstUsed[token] ?? 0) < day + DAY_MS)]);
			for (const token of needed) {
				if (ContractBlacklist.includes(token as Address)) continue;
				if (this.fetchedHistory[token as Address]?.history[day] !== undefined) continue;
				missing.set(token, [...(missing.get(token) ?? []), day]);
			}
		}
		return missing;
	}

	private addPastPrice(address: Address, day: number, price: number) {
		const entry = this.fetchedHistory[address];
		if (entry) {
			this.fetchedHistory[address] = { ...entry, history: { ...entry.history, [day]: price } };
			return;
		}
		const token = this.store.rows('tokens').find((t) => t.chainId === mainnet.id && t.address === address);
		this.fetchedHistory[address] = {
			chainId: mainnet.id as ChainId,
			address,
			name: token?.name ?? '',
			symbol: token?.symbol ?? '',
			decimals: token?.decimals ?? 18,
			timestamp: day,
			price: { chf: price },
			history: { [day]: price },
		};
	}

	private async storePastPrices(day: number, added: Record<string, number>) {
		await this.prisma.safeExecute(async () => {
			const where = { timestamp: BigInt(day) };
			const stored = await this.prisma.priceHistory.findUnique({ where });
			const prices = { ...added, ...(stored?.prices as Record<string, number>) };
			await this.prisma.priceHistory.upsert({ where, create: { ...where, prices }, update: { prices } });
		});
	}

	/** Ratios of all past days. A day that can not be computed keeps the ratio it has. */
	private async rebuildRatios(today: number) {
		const days = daysBetween(HISTORY_START, today);
		const usd = await this.source.getZchfUsd(days);
		const usdPrices: Record<number, number> = {};
		for (const day of days) usdPrices[day] = lastKnown(usd, day, CARRY_FORWARD_DAYS);
		const backing = await this.amplifier.getHistoricalBacking(days, usdPrices);

		const prices: DailyPrices = {};
		for (const [address, entry] of Object.entries(this.fetchedHistory)) prices[address] = entry.history;

		const ratios = collateralRatios({
			days,
			mintingUpdates: this.store.rows('mintingUpdates'),
			bridgeHistory: this.store.rows('stablecoinBridgeHistorys'),
			supply: this.store.rows('tokenSupplyDailys').filter((r) => r.token === zchfOf(r.chainId)),
			equity: this.store.rows('ecosystemDailys').filter((r) => r.chainId === mainnet.id),
			decimals: new Map(
				this.store
					.rows('tokens')
					.filter((t) => t.chainId === mainnet.id)
					.map((t) => [t.address, t.decimals])
			),
			prices,
			amplifierBacking: (day) => backing.get(day),
		});

		const { collateralRatioBySupply, collateralRatioByFreeFloat } = this.fetchedHistoryRatio;
		const same = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-9;
		const changed = ratios.filter(
			(r) => !same(collateralRatioBySupply[r.day], r.bySupply) || !same(collateralRatioByFreeFloat[r.day], r.byFreeFloat)
		);
		if (changed.length === 0) return;

		this.fetchedHistoryRatio = {
			timestamp: Math.max(this.fetchedHistoryRatio.timestamp, changed[changed.length - 1].day),
			collateralRatioBySupply: sortedByDay({
				...collateralRatioBySupply,
				...Object.fromEntries(changed.map((r) => [r.day, r.bySupply])),
			}),
			collateralRatioByFreeFloat: sortedByDay({
				...collateralRatioByFreeFloat,
				...Object.fromEntries(changed.map((r) => [r.day, r.byFreeFloat])),
			}),
		};
		for (const { day, bySupply, byFreeFloat } of changed) {
			await this.writeBackupHistoryRatio({
				timestamp: String(day),
				collateralRatioByFreeFloat: byFreeFloat,
				collateralRatioBySupply: bySupply,
			});
		}
		this.logger.log(`Ratio history: ${changed.length} of ${days.length} days updated`);
	}

	async updateHistoryPrices({ timestamp }: { timestamp: number }) {
		this.logger.debug('Updating History Prices');

		const pricesMapping = this.prices.getPricesMapping();
		const coll = Object.values(pricesMapping);

		if (!coll || coll.length == 0) return;

		const pricesQuery: PriceHistoryQueryObjectArray = {};
		let updatesCnt: number = 0;

		for (const erc of coll) {
			const addr = normalizeAddress(erc.address);
			const oldEntry = this.fetchedHistory[addr];

			if (!oldEntry) {
				this.logger.debug(`History for ${erc.name} not available, trying to fetch`);
				const price = await this.fetchSources(pricesMapping, erc);

				if (price != null) {
					updatesCnt += 1;
					pricesQuery[addr] = {
						...erc,
						timestamp,
						price: {
							chf: price,
						},
						history: {
							[timestamp]: price,
						},
					};
				}
			} else {
				// needs to update => try to fetch
				this.logger.debug(`History for ${erc.name} out of date, trying to fetch`);
				const price = await this.fetchSources(pricesMapping, erc);

				if (price != null) {
					updatesCnt += 1;
					const { chainId, name, symbol, decimals } = erc;
					pricesQuery[addr] = {
						...oldEntry,
						chainId,
						address: addr,
						name,
						symbol,
						decimals,
						timestamp,
						price: {
							chf: price,
						},
						history: { ...oldEntry.history, [timestamp]: price },
					};
				}
			}
		}

		if (updatesCnt > 0) this.logger.log(`History merging, ${updatesCnt} entries.`);
		this.fetchedHistory = { ...this.fetchedHistory, ...pricesQuery };

		if (updatesCnt > 0) {
			await this.writeBackupHistoryQuery({ timestamp: String(timestamp), mapping: pricesQuery });
		}
	}

	async updateHistoryRatio({ timestamp }: { timestamp: number }) {
		this.logger.debug('Updating History Ratio');

		// with a missing input the ratio would be wrong, so skip rather than store it
		const reserveInfo = this.equity.getEcosystemFpsInfo()?.reserve;
		const loaded = this.stablecoinBridge.isLoaded() && this.frankencoin.isLoaded();
		if (!loaded || !reserveInfo || Object.keys(this.fetchedHistory).length === 0) {
			this.logger.warn('Inputs not loaded yet, skipping ratio history');
			return;
		}

		const supply = this.frankencoin.getEcosystemFrankencoinInfo().token.supply;
		const reserve = reserveInfo.balance;
		const positions = this.positions.getOpenPositions();

		const positionData = positions.map((p) => {
			return {
				minted: formatFloat(BigInt(p.minted), 18),
				marketPrice: this.fetchedHistory[p.collateral]?.price?.chf || 0,
				liqPrice: formatFloat(BigInt(p.price), 36 - p.collateralDecimals),
			};
		});

		// Stablecoin bridges: the ZCHF they minted is backed 1:1 by their source coin
		const stablecoinBridges = this.stablecoinBridge.getList().list.map((b) => ({
			minted: formatFloat(BigInt(b.minted), 18),
			marketPrice: 1,
			liqPrice: 1,
		}));

		// Amplifiers: the ZCHF they minted is backed by the redemption value of their Uniswap positions.
		// `supply` above is the cross-chain total (sum over all chains in getEcosystemFrankencoinInfo), so the Optimism
		// amplifier's debt is in the denominator and its backing belongs in the numerator: include both amplifiers.
		// minted x marketPrice / liqPrice contributes exactly poolValueZchf.
		const amplifiers = (await this.amplifier.getAmplifiers()).map((a) => ({
			minted: formatFloat(BigInt(a.totalBorrowed), 18),
			marketPrice: a.avgCollRatio, // poolValue per 1 ZCHF of amplifier debt
			liqPrice: 1,
		}));

		const data = [...positionData, ...stablecoinBridges, ...amplifiers];

		const collMul = data.reduce((a, b) => {
			if (b.liqPrice == 0) return a;
			return a + (b.minted * b.marketPrice) / b.liqPrice;
		}, 0);

		const ratioBySupply = collMul / supply;
		const ratioByFreeFloat = collMul / (supply - reserve);

		this.fetchedHistoryRatio.timestamp = timestamp;
		this.fetchedHistoryRatio.collateralRatioBySupply = {
			...this.fetchedHistoryRatio.collateralRatioBySupply,
			[timestamp]: ratioBySupply,
		};
		this.fetchedHistoryRatio.collateralRatioByFreeFloat = {
			...this.fetchedHistoryRatio.collateralRatioByFreeFloat,
			[timestamp]: ratioByFreeFloat,
		};

		this.writeBackupHistoryRatio({
			timestamp: String(timestamp),
			collateralRatioByFreeFloat: ratioByFreeFloat,
			collateralRatioBySupply: ratioBySupply,
		});
	}
}

function zchfOf(chainId: number): string | undefined {
	const addresses = ADDRESS[chainId as ChainId] as { frankencoin?: string; ccipBridgedFrankencoin?: string } | undefined;
	const address = chainId === mainnet.id ? addresses?.frankencoin : addresses?.ccipBridgedFrankencoin;
	return address ? normalizeAddress(address) : undefined;
}
