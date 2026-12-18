import { formatUnits } from 'viem';
import { AnalyticsDailyLog, AnalyticsExposureItem, ApiMintingRevenue } from './analytics.types';

const ONE_YEAR_SECONDS = 365 * 86_400;

const EQUITY_FIELDS = ['totalInflow', 'totalOutflow', 'totalEquity', 'fpsTotalSupply', 'fpsPrice', 'earningsPerFPS'] as const;

type EquityValues = Record<(typeof EQUITY_FIELDS)[number], bigint>;

export type EcosystemRow = { chainId: number; day: string; savings: string | null } & {
	[K in keyof EquityValues]: string | null;
};

const toNumber = (value: bigint | string) => Number(formatUnits(BigInt(value), 18));

/**
 * One point per day on which any chain changed, ascending. Values are carried forward over days without activity,
 * for savings per chain. Same logic as `/ecosystem/daily` of the indexer.
 */
export function buildDailyLogs(rows: readonly EcosystemRow[]): AnalyticsDailyLog[] {
	const sorted = [...rows].sort((a, b) => Number(a.day) - Number(b.day) || a.chainId - b.chainId);
	const savings = new Map<number, bigint>();
	const equity = Object.fromEntries(EQUITY_FIELDS.map((field) => [field, 0n])) as EquityValues;
	const points: { timestamp: number; net: bigint }[] = [];
	const logs: AnalyticsDailyLog[] = [];
	let yearAgo = 0; // number of points at least 365 days old

	for (let i = 0; i < sorted.length; ) {
		const timestamp = Number(sorted[i].day);

		for (; i < sorted.length && Number(sorted[i].day) === timestamp; i++) {
			const row = sorted[i];
			if (row.savings !== null) savings.set(row.chainId, BigInt(row.savings));
			for (const field of EQUITY_FIELDS) if (row[field] !== null) equity[field] = BigInt(row[field]);
		}

		while (yearAgo < points.length && points[yearAgo].timestamp <= timestamp - ONE_YEAR_SECONDS) yearAgo++;
		const net = equity.totalInflow - equity.totalOutflow;
		// profits of the last 365 days
		const realizedNetEarnings = net - (points[yearAgo - 1]?.net ?? 0n);
		points.push({ timestamp, net });

		logs.push({
			date: new Date(timestamp * 1000).toISOString().slice(0, 10),
			timestamp,
			totalInflow: equity.totalInflow.toString(),
			totalOutflow: equity.totalOutflow.toString(),
			totalEquity: equity.totalEquity.toString(),
			totalSavings: [...savings.values()].reduce((a, b) => a + b, 0n).toString(),
			fpsTotalSupply: equity.fpsTotalSupply.toString(),
			fpsPrice: equity.fpsPrice.toString(),
			realizedNetEarnings: realizedNetEarnings.toString(),
			earningsPerFPS: equity.earningsPerFPS.toString(),
		});
	}

	return logs;
}

const CSV_AMOUNTS = [
	'totalInflow',
	'totalOutflow',
	'totalEquity',
	'totalSavings',
	'fpsTotalSupply',
	'fpsPrice',
	'realizedNetEarnings',
	'earningsPerFPS',
] as const;

/** Amounts in units instead of wei */
export function toCsv(logs: AnalyticsDailyLog[]): string {
	const header = ['date', 'timestamp', ...CSV_AMOUNTS].join(', ');
	const lines = logs.map((log) => [log.date, log.timestamp, ...CSV_AMOUNTS.map((key) => formatUnits(BigInt(log[key]), 18))].join(', '));
	return [header, ...lines].join('\n') + '\n';
}

export type ExposurePosition = {
	chainId: number;
	collateral: string;
	isOriginal: boolean;
	minted: string;
	limitForClones: string;
	reserveContribution: number;
	/** current rate: V2 base rate plus risk premium */
	annualInterestPPM: number;
};

export type ExposureReserve = { equity: number; fpsPrice: number; fpsTotalSupply: number };

/** Exposure of the reserve to each collateral, over the open positions */
export function buildExposures(
	positions: readonly ExposurePosition[],
	token: (chainId: number, address: string) => { name: string; symbol: string },
	reserve: ExposureReserve
): AnalyticsExposureItem[] {
	const groups = new Map<string, ExposurePosition[]>();
	for (const position of positions) {
		const key = `${position.chainId}:${position.collateral}`;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(position);
	}

	return [...groups.values()].map((list) => {
		const { chainId, collateral } = list[0];
		let minted = 0n;
		let limit = 0n;
		let interest = 0n; // minted * effective rate
		let contribution = 0n; // minted * reserve contribution
		let originals = 0;

		for (const p of list) {
			const amount = BigInt(p.minted);
			// the reserve part of the minted amount carries no interest for the borrower
			const effectivePPM = Math.floor((p.annualInterestPPM * 1_000_000) / (1_000_000 - p.reserveContribution));
			minted += amount;
			limit += BigInt(p.limitForClones);
			interest += amount * BigInt(effectivePPM);
			contribution += amount * BigInt(p.reserveContribution);
			if (p.isOriginal) originals++;
		}

		const totalMinted = toNumber(minted);
		const totalContribution = toNumber(contribution / 1_000_000n);
		const interestAverage = minted > 0n ? Math.floor(Number(interest) / Number(minted)) / 1_000_000 : 0;
		const totalTheta = (interestAverage * totalMinted) / 365;

		// FPS price if all of this collateral was lost
		const fpsPriceWiped = ((reserve.equity + totalContribution - totalMinted) * 3) / reserve.fpsTotalSupply;

		return {
			collateral: { address: collateral as AnalyticsExposureItem['collateral']['address'], chainId, ...token(chainId, collateral) },
			positions: { open: list.length, originals, clones: list.length - originals },
			mint: {
				totalMinted,
				totalContribution,
				totalLimit: toNumber(limit),
				totalMintedRatio: limit > 0n ? Number((minted * 1_000_000n) / limit) / 1_000_000 : 0,
				interestAverage,
				totalTheta,
				thetaPerFpsToken: totalTheta / reserve.fpsTotalSupply,
			},
			reserveRiskWiped: {
				fpsPrice: Math.max(fpsPriceWiped, 0),
				riskRatio: Math.round(1_000_000 * (1 - fpsPriceWiped / reserve.fpsPrice)) / 1_000_000,
			},
		};
	});
}

export function buildMintingRevenue(
	rows: readonly {
		chainId: number;
		date: string;
		hub: string;
		kind: string;
		timestamp: string;
		excessProfit: string;
		reserveReleased: string;
		lossCovered: string;
		count: string;
	}[]
): ApiMintingRevenue {
	const zero = () => ({ excessProfit: 0, reserveReleased: 0, lossCovered: 0, net: 0, count: 0 });
	const totals: ApiMintingRevenue['totals'] = { Challenge: zero(), ForcedSale: zero() };

	const days = rows
		.map((row) => {
			const excessProfit = toNumber(row.excessProfit);
			const reserveReleased = toNumber(row.reserveReleased);
			const lossCovered = toNumber(row.lossCovered);
			const net = excessProfit + reserveReleased - lossCovered;
			const { chainId, date, hub, kind } = row;
			return {
				chainId,
				date,
				hub,
				kind,
				timestamp: Number(row.timestamp),
				excessProfit,
				reserveReleased,
				lossCovered,
				net,
				count: Number(row.count),
			};
		})
		.sort((a, b) => a.timestamp - b.timestamp);

	for (const day of days) {
		const total = totals[day.kind as keyof ApiMintingRevenue['totals']];
		if (!total) continue;
		for (const key of ['excessProfit', 'reserveReleased', 'lossCovered', 'net', 'count'] as const) total[key] += day[key];
	}

	return { totals, days };
}
