process.env.ALCHEMY_RPC_KEY ??= 'test';
process.env.COINGECKO_API_KEY ??= 'test';
process.env.THE_GRAPH_KEY ??= 'test';

import { PricesHistoryService } from './prices.history.service';
import { DAY_MS } from './prices.history.math';

const TOKEN = '0x00000000000000000000000000000000000000c1';
const START = Date.UTC(2025, 8, 29);
const TODAY = START + 5 * DAY_MS;
const day = (n: number) => START + n * DAY_MS;
const e18 = (n: number) => String(BigInt(n) * 10n ** 18n);

/** A database that has the days 0 and 4 only, as after restoring an old backup */
async function setup(getPrices: (token: string, days: number[]) => Promise<Record<number, number>>) {
	const rows = new Map<bigint, any>([
		[BigInt(day(0)), { timestamp: BigInt(day(0)), prices: { [TOKEN]: 20, '0xother': 1 } }],
		[BigInt(day(4)), { timestamp: BigInt(day(4)), prices: { [TOKEN]: 24 } }],
	]);
	const ratios = new Map<bigint, any>();
	const prisma = {
		ready: async () => true,
		safeExecute: (run: () => Promise<unknown>) => run(),
		priceHistory: {
			findMany: async () => [...rows.values()],
			findUnique: async ({ where }) => rows.get(where.timestamp) ?? null,
			upsert: async ({ where, create }) => rows.set(where.timestamp, create),
		},
		priceHistoryRatio: {
			findMany: async () => [],
			upsert: async ({ where, create }) => ratios.set(where.timestamp, create),
		},
	};
	const tables = {
		positions: [{ collateral: TOKEN, created: String(START / 1000) }],
		mintingUpdates: [
			{
				chainId: 1,
				position: '0xp',
				count: '1',
				created: String(START / 1000),
				collateral: TOKEN,
				minted: e18(100),
				price: e18(10),
				reserveContribution: 0,
			},
		],
		tokens: [{ chainId: 1, address: TOKEN, name: 'Token', symbol: 'TKN', decimals: 18 }],
		tokenSupplyDailys: [
			{ chainId: 1, token: '0xb58e61c3098d85632df34eecfb899a1ed80921cb', day: String(START / 1000), supply: e18(100) },
		],
		ecosystemDailys: [{ chainId: 1, day: String(START / 1000), totalEquity: e18(0) }],
		stablecoinBridgeHistorys: [],
	};
	const source = { getPrices: jest.fn(getPrices), getZchfUsd: async () => ({}) };
	const service = new PricesHistoryService(
		prisma as any,
		{ getPricesMapping: () => ({ [TOKEN]: {} }) } as any,
		{} as any,
		{ getHistoricalBacking: async (days: number[]) => new Map(days.map((d) => [d, 0])) } as any,
		{} as any,
		{} as any,
		{} as any,
		{ isLoaded: () => true, rows: (table: string) => tables[table] } as any,
		source as any
	);
	(service as any).logger.warn = () => undefined;
	(service as any).logger.log = () => undefined;
	await (service as any).restored;
	const rebuild = () => (service as any).rebuildPastDays(TODAY);
	return { service, rows, ratios, source, rebuild };
}

describe('PricesHistoryService', () => {
	it('fills the days the database does not have and keeps the ones it has', async () => {
		const { service, rows, ratios, source, rebuild } = await setup(async () => ({ [day(1)]: 21, [day(3)]: 23 }));
		await rebuild();

		expect(source.getPrices).toHaveBeenCalledWith(TOKEN, [day(1), day(2), day(3)]);
		// day 2 has no price anywhere: carried forward
		expect(Object.values(service.getHistory()[TOKEN].history)).toEqual([20, 21, 21, 23, 24]);
		expect(rows.get(BigInt(day(0))).prices).toEqual({ [TOKEN]: 20, '0xother': 1 });
		expect(rows.get(BigInt(day(2))).prices).toEqual({ [TOKEN]: 21 });

		expect(Object.keys(service.getRatio().collateralRatioBySupply)).toHaveLength(5);
		expect(service.getRatio().collateralRatioBySupply[day(3)]).toBeCloseTo(2.3);
		expect(ratios.size).toBe(5);
	});

	it('runs once a day when everything is filled', async () => {
		const { source, rebuild } = await setup(async (_, days) => Object.fromEntries(days.map((d) => [d, 20])));
		await rebuild();
		await rebuild();
		expect(source.getPrices).toHaveBeenCalledTimes(1);
	});

	it('tries again when a source fails, without making up prices', async () => {
		let fail = true;
		const { service, rebuild } = await setup(async (_, days) => {
			if (fail) throw new Error('down');
			return Object.fromEntries(days.map((d) => [d, 22]));
		});
		await rebuild();
		expect(service.getHistory()[TOKEN].history[day(1)]).toBeUndefined();
		expect(service.getRatio().collateralRatioBySupply[day(1)]).toBeUndefined();

		fail = false;
		await rebuild();
		expect(service.getHistory()[TOKEN].history[day(1)]).toBe(22);
		expect(service.getRatio().collateralRatioBySupply[day(1)]).toBeCloseTo(2.2);
	});
});
