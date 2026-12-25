import { MintingUpdateRow, StablecoinBridgeHistoryRow, TokenSupplyDailyRow, EcosystemDailyRow } from 'core/indexer/indexer.types';
import { formatFloat } from 'utils/format';

export const DAY_MS = 86_400_000;

/** Prices by token address, then by start of day in milliseconds */
export type DailyPrices = Record<string, Record<number, number>>;

export type RatioInputs = {
	/** ascending, start of day in milliseconds */
	days: readonly number[];
	mintingUpdates: readonly MintingUpdateRow[];
	bridgeHistory: readonly StablecoinBridgeHistoryRow[];
	/** ZCHF only, one token per chain */
	supply: readonly TokenSupplyDailyRow[];
	/** mainnet only */
	equity: readonly EcosystemDailyRow[];
	decimals: ReadonlyMap<string, number>;
	prices: DailyPrices;
	/** value in ZCHF of what backs the amplifiers, undefined: not known for that day */
	amplifierBacking: (day: number) => number | undefined;
};

export type DailyRatio = { day: number; bySupply: number; byFreeFloat: number };

/** Without a price for more than this share of the supply a day is left out, its ratio would be too low */
const MAX_UNPRICED_SHARE = 0.01;

/** Start of every day from `from` until and without `until` */
export function daysBetween(from: number, until: number): number[] {
	const days: number[] = [];
	for (let day = from - (from % DAY_MS); day < until; day += DAY_MS) days.push(day);
	return days;
}

/** The last point at or before the end of each day. Days before the first point are left out. */
export function closingValues(points: readonly { time: number; value: number }[], days: readonly number[]): Record<number, number> {
	const sorted = [...points].sort((a, b) => a.time - b.time);
	const result: Record<number, number> = {};
	let next = 0;
	for (const day of days) {
		while (next < sorted.length && sorted[next].time < day + DAY_MS) next++;
		if (next > 0) result[day] = sorted[next - 1].value;
	}
	return result;
}

/** The same values, ascending by day */
export function sortedByDay(values: Record<number, number>): Record<number, number> {
	return Object.fromEntries(Object.entries(values).sort(([a], [b]) => Number(a) - Number(b)));
}

/** The value of the closest earlier day, not older than `maxDays` */
export function lastKnown(values: Record<number, number> | undefined, day: number, maxDays: number): number | undefined {
	for (let i = 0; i <= maxDays; i++) {
		const value = values?.[day - i * DAY_MS];
		if (value !== undefined) return value;
	}
	return undefined;
}

/** Collaterals that backed ZCHF at the end of each day */
export function collateralsByDay(updates: readonly MintingUpdateRow[], days: readonly number[]): Map<number, Set<string>> {
	const result = new Map<number, Set<string>>();
	const replay = replayer(
		byLog(updates),
		(u) => Number(u.created),
		(u) => `${u.chainId}:${u.position}`
	);
	for (const day of days) {
		const collaterals = new Set<string>();
		for (const update of replay(day).values()) if (BigInt(update.minted) > 0n) collaterals.add(update.collateral);
		result.set(day, collaterals);
	}
	return result;
}

/**
 * The collateral ratios at the end of each day, computed from the state of the protocol on that day.
 * Same definition as `PricesHistoryService.updateHistoryRatio`, which computes the current day from live values.
 */
export function collateralRatios(inputs: RatioInputs): DailyRatio[] {
	const positions = replayer(
		byLog(inputs.mintingUpdates),
		(u) => Number(u.created),
		(u) => `${u.chainId}:${u.position}`
	);
	const bridges = replayer(
		[...inputs.bridgeHistory].sort((a, b) => Number(a.created) - Number(b.created) || a.logIndex - b.logIndex),
		(b) => Number(b.created),
		(b) => `${b.chainId}:${b.bridge}`
	);
	const supplies = replayer(
		byDay(inputs.supply),
		(s) => Number(s.day),
		(s) => String(s.chainId)
	);
	const equities = replayer(
		byDay(inputs.equity.filter((e) => e.totalEquity !== null)),
		(e) => Number(e.day),
		(e) => String(e.chainId)
	);

	const result: DailyRatio[] = [];
	for (const day of inputs.days) {
		let backing = 0;
		let minterReserve = 0;
		let unpriced = 0;

		for (const update of positions(day).values()) {
			const minted = formatFloat(BigInt(update.minted), 18);
			if (minted === 0) continue;
			minterReserve += (minted * update.reserveContribution) / 1_000_000;

			const decimals = inputs.decimals.get(update.collateral);
			const price = inputs.prices[update.collateral]?.[day];
			if (price === undefined || decimals === undefined) {
				unpriced += minted;
				continue;
			}
			const liqPrice = formatFloat(BigInt(update.price), 36 - decimals);
			if (liqPrice > 0) backing += (minted * price) / liqPrice;
		}

		// the ZCHF minted by a stablecoin bridge is backed 1:1 by its source coin
		for (const bridge of bridges(day).values()) backing += formatFloat(BigInt(bridge.minted), 18);

		const amplifiers = inputs.amplifierBacking(day);
		const equity = [...equities(day).values()][0];
		const supply = [...supplies(day).values()].reduce((sum, s) => sum + formatFloat(BigInt(s.supply), 18), 0);
		if (amplifiers === undefined || !equity || supply === 0 || unpriced / supply > MAX_UNPRICED_SHARE) continue;
		backing += amplifiers;

		const reserve = formatFloat(BigInt(equity.totalEquity), 18) + minterReserve;
		result.push({ day, bySupply: backing / supply, byFreeFloat: backing / (supply - reserve) });
	}
	return result;
}

/** State at the end of a day: the latest row of each key. Days have to be asked for in ascending order. */
export function replayer<R>(sorted: readonly R[], seconds: (row: R) => number, key: (row: R) => string) {
	const state = new Map<string, R>();
	let next = 0;
	return (day: number): ReadonlyMap<string, R> => {
		const end = (day + DAY_MS) / 1000;
		for (; next < sorted.length && seconds(sorted[next]) < end; next++) state.set(key(sorted[next]), sorted[next]);
		return state;
	};
}

const byLog = (rows: readonly MintingUpdateRow[]) =>
	[...rows].sort((a, b) => Number(a.created) - Number(b.created) || Number(a.count) - Number(b.count));

const byDay = <R extends { day: string }>(rows: readonly R[]) => [...rows].sort((a, b) => Number(a.day) - Number(b.day));
