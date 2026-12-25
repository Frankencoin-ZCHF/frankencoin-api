import { closingValues, collateralRatios, collateralsByDay, DAY_MS, daysBetween, lastKnown, RatioInputs } from './prices.history.math';

const D0 = Date.UTC(2026, 0, 1);
const D1 = D0 + DAY_MS;
const D2 = D1 + DAY_MS;
const at = (day: number, hour: number) => String((day + hour * 3_600_000) / 1000);
const e18 = (n: number) => String(BigInt(n) * 10n ** 18n);

const update = (over: object) =>
	({
		chainId: 1,
		position: '0xp',
		count: '1',
		collateral: '0xc',
		minted: e18(100),
		price: e18(10),
		reserveContribution: 200_000,
		...over,
	}) as any;

const inputs = (over: Partial<RatioInputs> = {}): RatioInputs => ({
	days: [D0, D1, D2],
	mintingUpdates: [
		update({ created: at(D0, 5) }),
		// the last update of a day counts, whatever the order of the rows
		update({ created: at(D1, 20), count: '3', minted: e18(200) }),
		update({ created: at(D1, 10), count: '2', minted: e18(50) }),
	],
	bridgeHistory: [{ chainId: 1, bridge: '0xb', logIndex: 0, created: at(D2, 1), minted: e18(40) } as any],
	supply: [
		{ chainId: 1, day: String(D0 / 1000), supply: e18(100) } as any,
		{ chainId: 1, day: String(D1 / 1000), supply: e18(200) } as any,
		{ chainId: 10, day: String(D2 / 1000), supply: e18(50) } as any,
	],
	equity: [{ chainId: 1, day: String(D0 / 1000), totalEquity: e18(30) } as any],
	decimals: new Map([['0xc', 18]]),
	prices: { '0xc': { [D0]: 20, [D1]: 15, [D2]: 20 } },
	amplifierBacking: () => 0,
	...over,
});

describe('price history math', () => {
	it('lists full days', () => {
		expect(daysBetween(D0 + 5, D2)).toEqual([D0, D1]);
	});

	it('takes the last value of a day and carries it over days without one', () => {
		const points = [
			{ time: D1 + 5, value: 2 },
			{ time: D1 + 1, value: 1 },
		];
		expect(closingValues(points, [D0, D1, D2])).toEqual({ [D1]: 2, [D2]: 2 });
	});

	it('looks back a limited number of days', () => {
		expect(lastKnown({ [D0]: 7 }, D2, 2)).toBe(7);
		expect(lastKnown({ [D0]: 7 }, D2, 1)).toBeUndefined();
		expect(lastKnown(undefined, D2, 1)).toBeUndefined();
	});

	it('knows which collaterals were in use', () => {
		const updates = [update({ created: at(D0, 5) }), update({ created: at(D1, 5), count: '2', minted: '0' })];
		const result = collateralsByDay(updates, [D0, D1]);
		expect([...result.get(D0)]).toEqual(['0xc']);
		expect([...result.get(D1)]).toEqual([]);
	});

	it('computes the ratios from the state at the end of each day', () => {
		const [d0, d1, d2] = collateralRatios(inputs());
		// 100 minted at a liquidation price of 10, worth 20. Reserve: 30 equity and 20 minter reserve
		expect(d0).toEqual({ day: D0, bySupply: 2, byFreeFloat: 4 });
		expect(d1.bySupply).toBeCloseTo(300 / 200);
		expect(d1.byFreeFloat).toBeCloseTo(300 / (200 - 70));
		// supply of both chains, bridge backed 1:1
		expect(d2.bySupply).toBeCloseTo((400 + 40) / 250);
	});

	it('leaves out days whose inputs are not known', () => {
		expect(collateralRatios(inputs({ prices: { '0xc': { [D1]: 15 } } })).map((r) => r.day)).toEqual([D1]);
		expect(collateralRatios(inputs({ amplifierBacking: (day) => (day === D1 ? undefined : 0) })).map((r) => r.day)).toEqual([D0, D2]);
	});
});
