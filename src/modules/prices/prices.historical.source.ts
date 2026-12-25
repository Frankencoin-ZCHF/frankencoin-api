import { ADDRESS } from '@frankencoin/zchf';
import { Injectable, Logger } from '@nestjs/common';
import { IndexerStore } from 'core/indexer/indexer.store';
import { formatFloat, normalizeAddress } from 'utils/format';
import { mainnet } from 'viem/chains';
import { closingValues, DAY_MS } from './prices.history.math';

const TIMEOUT_MS = 30_000;
/** DefiLlama points per request */
const BATCH_SIZE = 100;
/** How far from the end of the day a DefiLlama price may be */
const SEARCH_WIDTH = '12h';

const ZCHF = normalizeAddress(ADDRESS[mainnet.id].frankencoin);
const FPS = normalizeAddress(ADDRESS[mainnet.id].equity);
const CHFAU = normalizeAddress(ADDRESS[mainnet.id].chfauToken);
const XAUT = '0x68749665ff8d2d112fa859aa293f07a622782f38'; // one troy ounce of gold
const GRAMS_PER_OUNCE = 31.1034768;

/** Gold tokens without a price history of their own, in ounces per token */
const GOLD_TOKENS: Record<string, number> = {
	'0x2bd214946806dbee88dd3b44b26a21759723d8a2': 1, // SGG, trades a few percent above the gold price
	'0xc174b12b3195d9887e8da7aa886ec11c13101060': 1 / GRAMS_PER_OUNCE, // wXAUH, one gram
};

const REALU = '0x553c7f9c780316fc1d34b8e14ac2465ab22a090b';

/** Shares that Aktionariat has the full price history of, in CHF */
const AKTIONARIAT_TICKERS: Record<string, string> = {
	[REALU]: 'REALU',
	'0x343324f53cbeee3ee6d171f2a20f005964c98047': 'LENDS',
	'0x8747a3114ef7f0eebd3eb337f745e31dbf81a952': 'DQTS',
};

/** Prices of past days, all in CHF. Methods throw if a source fails, a missing price is just not in the result. */
@Injectable()
export class HistoricalPriceSource {
	private readonly logger = new Logger(HistoricalPriceSource.name);
	/** USD per ZCHF by day, past days do not change */
	private readonly zchfUsd: Record<number, number> = {};

	constructor(private readonly store: IndexerStore) {}

	async getPrices(token: string, days: readonly number[]): Promise<Record<number, number>> {
		if (token === ZCHF || token === CHFAU) return Object.fromEntries(days.map((day) => [day, 1]));
		if (token === FPS) return this.fpsPrices(days);

		const ounces = GOLD_TOKENS[token];
		if (ounces) return mapValues(await this.defillamaChf(XAUT, days), (price) => price * ounces);

		// DefiLlama has REALU only for some time and not at the price it traded at
		const prices = token === REALU ? {} : await this.defillamaChf(token, days);
		const ticker = AKTIONARIAT_TICKERS[token];
		const missing = days.filter((day) => prices[day] === undefined);
		return ticker && missing.length > 0 ? { ...prices, ...(await this.aktionariat(ticker, missing)) } : prices;
	}

	/** USD per ZCHF */
	async getZchfUsd(days: readonly number[]): Promise<Record<number, number>> {
		const missing = days.filter((day) => this.zchfUsd[day] === undefined);
		if (missing.length > 0) Object.assign(this.zchfUsd, await this.defillamaUsd(ZCHF, missing));
		return this.zchfUsd;
	}

	private fpsPrices(days: readonly number[]): Record<number, number> {
		const points = this.store
			.rows('ecosystemDailys')
			.filter((r) => r.chainId === mainnet.id && r.fpsPrice !== null)
			.map((r) => ({ time: Number(r.day) * 1000, value: formatFloat(BigInt(r.fpsPrice), 18) }));
		return mapValues(closingValues(points, days), round);
	}

	private async defillamaChf(token: string, days: readonly number[]): Promise<Record<number, number>> {
		const [usd, zchf] = await Promise.all([this.defillamaUsd(token, days), this.getZchfUsd(days)]);
		const chf: Record<number, number> = {};
		for (const day of days) if (usd[day] && zchf[day]) chf[day] = round(usd[day] / zchf[day]);
		return chf;
	}

	private async defillamaUsd(token: string, days: readonly number[]): Promise<Record<number, number>> {
		const coin = `ethereum:${token}`;
		const result: Record<number, number> = {};

		for (let i = 0; i < days.length; i += BATCH_SIZE) {
			const batch = days.slice(i, i + BATCH_SIZE);
			// one minute before the end of the day, like the last hourly update of a day
			const times = batch.map((day) => (day + DAY_MS) / 1000 - 60);
			const coins = encodeURIComponent(JSON.stringify({ [coin]: times }));
			const url = `https://coins.llama.fi/batchHistorical?coins=${coins}&searchWidth=${SEARCH_WIDTH}`;
			const data = await getJson<{ coins: Record<string, { prices: { timestamp: number; price: number }[] }> }>(url);

			const points = data.coins?.[coin]?.prices ?? [];
			for (const [index, day] of batch.entries()) {
				const nearest = points
					.map((p) => ({ price: p.price, distance: Math.abs(p.timestamp - times[index]) }))
					.filter((p) => p.price > 0 && p.distance <= 12 * 3600)
					.sort((a, b) => a.distance - b.distance)[0];
				if (nearest) result[day] = nearest.price;
			}
		}

		this.logger.debug(`DefiLlama: ${Object.keys(result).length} of ${days.length} days for ${token}`);
		return result;
	}

	/** The last trade before the end of the day */
	private async aktionariat(ticker: string, days: readonly number[]): Promise<Record<number, number>> {
		const data = await getJson<{ points: { t: number; v: number }[] }>(`https://api.aktionariat.com/prices?ticker=${ticker}`);
		return closingValues(
			(data.points ?? []).map((p) => ({ time: p.t, value: p.v })),
			days
		);
	}
}

async function getJson<T>(url: string): Promise<T> {
	const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
	return (await response.json()) as T;
}

/** Four decimals, like the current prices */
const round = (value: number) => Math.floor(value * 10_000) / 10_000;

function mapValues(values: Record<number, number>, map: (value: number) => number): Record<number, number> {
	return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, round(map(value))]));
}
