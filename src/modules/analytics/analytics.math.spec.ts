import { buildDailyLogs, buildExposures, buildMintingRevenue, EcosystemRow, toCsv } from './analytics.math';

const DAY = 86_400;
const e18 = (n: number) => (BigInt(n) * 10n ** 18n).toString();

function row(chainId: number, day: number, values: Partial<EcosystemRow> = {}): EcosystemRow {
	return {
		chainId,
		day: String(day * DAY),
		savings: null,
		totalInflow: null,
		totalOutflow: null,
		totalEquity: null,
		fpsTotalSupply: null,
		fpsPrice: null,
		earningsPerFPS: null,
		...values,
	};
}

describe('buildDailyLogs', () => {
	const logs = buildDailyLogs([
		row(1, 400, { totalInflow: '150', totalOutflow: '20' }),
		row(1, 1, { totalInflow: '100', totalOutflow: '10', savings: '5', fpsPrice: '3' }),
		row(10, 2, { savings: '7' }),
	]);

	it('sums savings over chains and carries values forward', () => {
		expect(logs.map((l) => l.totalSavings)).toEqual(['5', '12', '12']);
		expect(logs.map((l) => l.fpsPrice)).toEqual(['3', '3', '3']);
		expect(logs[0].date).toBe('1970-01-02');
	});

	it('takes the earnings of the last 365 days', () => {
		expect(logs.map((l) => l.realizedNetEarnings)).toEqual(['90', '90', '40']);
	});

	it('writes amounts in units to csv', () => {
		const [header, first] = toCsv(logs).split('\n');
		expect(header.startsWith('date, timestamp, totalInflow')).toBe(true);
		expect(first.startsWith(`1970-01-02, ${DAY}, 0.0000000000000001, `)).toBe(true);
	});
});

describe('buildExposures', () => {
	const position = {
		chainId: 1,
		collateral: '0xaa',
		isOriginal: true,
		minted: e18(100),
		limitForClones: e18(1000),
		reserveContribution: 200_000,
		annualInterestPPM: 40_000,
	};

	it('aggregates the positions of a collateral', () => {
		const [exposure] = buildExposures(
			[position, { ...position, isOriginal: false, limitForClones: '0' }],
			() => ({ name: 'Token', symbol: 'TKN' }),
			{ equity: 1000, fpsPrice: 3, fpsTotalSupply: 1000 }
		);

		expect(exposure.positions).toEqual({ open: 2, originals: 1, clones: 1 });
		expect(exposure.mint).toMatchObject({ totalMinted: 200, totalContribution: 40, totalMintedRatio: 0.2, interestAverage: 0.05 });
		expect(exposure.reserveRiskWiped.fpsPrice).toBeCloseTo(2.52);
		expect(exposure.reserveRiskWiped.riskRatio).toBeCloseTo(0.16);
	});
});

describe('buildMintingRevenue', () => {
	it('totals per kind, net of covered losses', () => {
		const day = {
			chainId: 1,
			date: 'd',
			hub: 'V2',
			kind: 'Challenge',
			timestamp: '1',
			excessProfit: e18(5),
			reserveReleased: e18(3),
			lossCovered: e18(1),
			count: '1',
		};

		expect(buildMintingRevenue([day, day]).totals.Challenge).toEqual({
			excessProfit: 10,
			reserveReleased: 6,
			lossCovered: 2,
			net: 14,
			count: 2,
		});
	});
});
