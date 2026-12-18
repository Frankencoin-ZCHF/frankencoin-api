import { leadrateModules } from './savings.leadrate.status';
import { LeadrateProposedQuery, LeadrateRateQuery } from './savings.leadrate.types';

const rate = (chainId: number, module: string, count: number, approvedRate: number) =>
	({ chainId, module, count, approvedRate, created: count, blockheight: 1, txHash: '0x' }) as LeadrateRateQuery;
const proposal = (chainId: number, module: string, count: number, nextRate: number, nextChange: number) =>
	({
		chainId,
		module,
		count,
		nextRate,
		nextChange,
		created: count,
		blockheight: 1,
		txHash: '0x',
		proposer: '0x',
	}) as LeadrateProposedQuery;

const synced = { source: { chainId: 1, module: 'a' }, target: { chainId: 8453, module: 'b' } };
const NOW = 1000_000;

describe('leadrate modules', () => {
	it('takes the latest rate and proposal by count', () => {
		const [m] = leadrateModules([rate(1, 'x', 2, 200), rate(1, 'x', 1, 100)], [proposal(1, 'x', 1, 200, 10)], synced, NOW);
		expect(m.rate.approvedRate).toBe(200);
		expect(m.open).toBe(false);
	});

	it('is open while proposed, pending or not yet synced', () => {
		const changed = leadrateModules([rate(1, 'x', 1, 100)], [proposal(1, 'x', 1, 200, 10)], synced, NOW)[0];
		expect(changed).toMatchObject({ isProposal: true, isPending: false, open: true });

		const pending = leadrateModules([rate(1, 'x', 1, 100)], [proposal(1, 'x', 1, 100, 2000)], synced, NOW)[0];
		expect(pending).toMatchObject({ isProposal: false, isPending: true, open: true });

		const unsynced = leadrateModules([rate(1, 'a', 1, 100), rate(8453, 'b', 1, 90)], [proposal(1, 'a', 1, 100, 10)], synced, NOW)[0];
		expect(unsynced).toMatchObject({ isSynced: false, open: true });
	});

	it('is never open without a proposal', () => {
		const [m] = leadrateModules([rate(1, 'a', 1, 100), rate(8453, 'b', 1, 90)], [], synced, NOW);
		expect(m).toMatchObject({ proposal: null, isSynced: false, open: false });
	});
});
