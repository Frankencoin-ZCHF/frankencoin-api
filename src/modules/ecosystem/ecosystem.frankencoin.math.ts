import { formatUnits } from 'viem';
import { ApiFrankencoinSupply } from './ecosystem.frankencoin.types';

/** Protocol totals of the per chain key values */
export function sumEcosystem(rows: readonly { chainId: number; id: string; amount: string }[], chainId?: number): Map<string, bigint> {
	const totals = new Map<string, bigint>();
	for (const row of rows) {
		if (chainId !== undefined && row.chainId !== chainId) continue;
		totals.set(row.id, (totals.get(row.id) ?? 0n) + BigInt(row.amount));
	}
	return totals;
}

/**
 * One point per day on which any chain changed, ascending. A chain's supply is carried forward over days
 * without activity. `rows` have to be of one token per chain.
 */
export function buildSupplyHistory(
	rows: readonly { chainId: number; day: string; supply: string }[],
	chainIds: readonly number[]
): ApiFrankencoinSupply[] {
	const sorted = [...rows].sort((a, b) => Number(a.day) - Number(b.day));
	const latest = new Map<number, bigint>(chainIds.map((id) => [id, 0n]));
	const points: ApiFrankencoinSupply[] = [];

	for (let i = 0; i < sorted.length; ) {
		const day = sorted[i].day;
		for (; i < sorted.length && sorted[i].day === day; i++) latest.set(sorted[i].chainId, BigInt(sorted[i].supply));

		const allocation: Record<number, number> = {};
		let total = 0n;
		for (const [chainId, supply] of latest) {
			allocation[chainId] = Number(formatUnits(supply, 18));
			total += supply;
		}
		points.push({ created: Number(day), supply: Number(formatUnits(total, 18)), allocation });
	}

	return points;
}
