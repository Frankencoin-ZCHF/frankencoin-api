import { paginate } from './positions.utils';
import { currentRates, debtOf, lastUpdateOfYear, ownerHistory, toPosition } from './positions.views';
import { MintingUpdateQuery, OwnerTransferQuery } from './positions.types';

const ts = (iso: string) => Date.parse(iso) / 1000;
const row = (patch: object = {}) =>
	({
		chainId: 1,
		position: '0xa',
		version: 2,
		owner: '0xb',
		collateral: '0xc',
		original: '0xa',
		parent: '0xa',
		isOriginal: true,
		price: (2n * 10n ** 18n).toString(),
		collateralBalance: (10n * 10n ** 18n).toString(),
		minted: (5n * 10n ** 18n).toString(),
		riskPremiumPPM: 10_000,
		annualInterestPPM: null,
		availableForClones: '7',
		availableForMinting: '8',
		limitForClones: '9',
		closed: false,
		denied: false,
		...patch,
	}) as any;
const token = { name: 'T', symbol: 'T', decimals: 18 } as any;

describe('positions views', () => {
	it('computes limit, availability and the V2 rate', () => {
		const p = toPosition(row(), token, 30_000);
		expect(p.limitForPosition).toBe((20n * 10n ** 18n).toString());
		expect(p.availableForPosition).toBe((15n * 10n ** 18n).toString());
		expect(p.annualInterestPPM).toBe(40_000);
	});

	it('reports no availability for closed or denied positions', () => {
		const p = toPosition(row({ denied: true }), token, 0);
		expect([p.availableForPosition, p.availableForClones, p.availableForMinting]).toEqual(['0', '0', '0']);
	});

	it('takes the latest rate of the savings module only', () => {
		const change = (module: string, blockheight: string, approvedRate: number) =>
			({ chainId: 1, module, blockheight, count: '1', approvedRate }) as any;
		const rates = currentRates([change('0xS', '5', 1), change('0xs', '9', 2), change('0xother', '10', 3)], () => '0xS');
		expect(rates.get(1)).toBe(2);
	});

	it('builds the yearly owner history', () => {
		const transfer = (position: string, created: string, previousOwner: string, newOwner: string) =>
			({ chainId: 1, position, created: ts(created), previousOwner, newOwner }) as unknown as OwnerTransferQuery;

		const history = ownerHistory(
			'0xme' as any,
			[
				transfer('0x1', '2024-02-01', '0x0', '0xme'),
				transfer('0x2', '2024-03-01', '0x0', '0xme'),
				transfer('0x2', '2025-03-01', '0xme', '0xyou'),
			],
			(ref) => ts(ref.position === ('0x1' as any) ? '2025-06-01' : '2030-01-01'),
			Date.parse('2026-01-15')
		);

		expect(history.map((h) => [h.year, h.positions.map((p) => p.position)])).toEqual([
			[2024, ['0x1', '0x2']],
			[2025, []],
		]);
	});

	it('takes the last update of a year for the debt', () => {
		const update = (created: string, minted: string) =>
			({ created: ts(created), minted, reserveContribution: 200_000 }) as MintingUpdateQuery;
		const updates = [update('2025-01-01T00:00:00Z', '300'), update('2024-06-01', '200'), update('2024-01-01', '100')];
		expect(debtOf(lastUpdateOfYear(updates, 2024))).toBe(160n);
		expect(debtOf(lastUpdateOfYear(updates, 2023))).toBe(0n);
	});

	it('pages with a cursor that survives new items', () => {
		const key = (n: number) => String(n);
		const first = paginate([3, 2, 1], key, 2);
		expect(first).toEqual({ items: [3, 2], next: '2' });
		expect(paginate([4, 3, 2, 1], key, 2, first.next)).toEqual({ items: [1], next: null });
		expect(() => paginate([1], key, 1, 'x')).toThrow();
	});
});
