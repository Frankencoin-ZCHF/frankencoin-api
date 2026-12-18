import { buildSupplyHistory, sumEcosystem } from './ecosystem.frankencoin.math';

const e18 = (n: number) => (BigInt(n) * 10n ** 18n).toString();

describe('buildSupplyHistory', () => {
	it('carries the supply of each chain forward and starts every chain at zero', () => {
		const history = buildSupplyHistory(
			[
				{ chainId: 10, day: '172800', supply: e18(5) },
				{ chainId: 1, day: '86400', supply: e18(100) },
				{ chainId: 1, day: '259200', supply: e18(80) },
			],
			[1, 10]
		);

		expect(history).toEqual([
			{ created: 86400, supply: 100, allocation: { 1: 100, 10: 0 } },
			{ created: 172800, supply: 105, allocation: { 1: 100, 10: 5 } },
			{ created: 259200, supply: 85, allocation: { 1: 80, 10: 5 } },
		]);
	});
});

describe('sumEcosystem', () => {
	const rows = [
		{ chainId: 1, id: 'Equity:Profits', amount: '100' },
		{ chainId: 10, id: 'Equity:Profits', amount: '7' },
		{ chainId: 1, id: 'Equity:Losses', amount: '-3' },
	];

	it('sums over chains, or takes one chain', () => {
		expect(sumEcosystem(rows).get('Equity:Profits')).toBe(107n);
		expect(sumEcosystem(rows, 10)).toEqual(new Map([['Equity:Profits', 7n]]));
	});
});
