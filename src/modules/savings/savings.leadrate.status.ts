import { LeadrateModule, LeadrateProposedQuery, LeadrateRateQuery } from './savings.leadrate.types';

const key = (r: { chainId: number; module: string }) => `${r.chainId}:${r.module}`;

function latest<T extends { chainId: number; module: string; count: number }>(rows: readonly T[]): Map<string, T> {
	const result = new Map<string, T>();
	for (const row of rows) {
		if (!(result.get(key(row))?.count >= row.count)) result.set(key(row), row);
	}
	return result;
}

/** Current state per module. `synced` names a module whose rate has to follow to another one. */
export function leadrateModules(
	rates: readonly LeadrateRateQuery[],
	proposals: readonly LeadrateProposedQuery[],
	synced: { source: { chainId: number; module: string }; target: { chainId: number; module: string } },
	now: number
): LeadrateModule[] {
	const current = latest(rates);
	const proposed = latest(proposals);
	const target = current.get(key(synced.target));

	return [...current.values()]
		.sort((a, b) => a.chainId - b.chainId || a.module.localeCompare(b.module))
		.map((rate) => {
			const proposal = proposed.get(key(rate)) ?? null;
			const isProposal = !!proposal && rate.approvedRate !== proposal.nextRate;
			const isPending = !!proposal && proposal.nextChange * 1000 >= now;
			const isSynced = key(rate) !== key(synced.source) || !target || rate.approvedRate === target.approvedRate;

			return {
				chainId: rate.chainId,
				module: rate.module,
				rate,
				proposal,
				isProposal,
				isPending,
				isSynced,
				open: !!proposal && (isProposal || isPending || !isSynced),
			};
		});
}
