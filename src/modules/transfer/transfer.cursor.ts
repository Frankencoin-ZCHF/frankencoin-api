// Keyset pagination for in memory logs, newest first. The cursor names the last returned row, so pages stay
// stable while new rows arrive (running counters are per chain, an offset would shift).

export type LogKey = { created: number; chainId: number; count: number };

export function compareNewestFirst(a: LogKey, b: LogKey): number {
	return b.created - a.created || a.chainId - b.chainId || b.count - a.count;
}

export function encodeCursor({ created, chainId, count }: LogKey): string {
	return `${created}-${chainId}-${count}`;
}

export function decodeCursor(cursor: string): LogKey | undefined {
	const match = /^(\d+)-(\d+)-(\d+)$/.exec(cursor);
	if (!match) return undefined;
	return { created: Number(match[1]), chainId: Number(match[2]), count: Number(match[3]) };
}

/** `rows` must be sorted with `compareNewestFirst` */
export function pageNewestFirst<T extends LogKey>(
	rows: readonly T[],
	{ limit, after, filter }: { limit: number; after?: LogKey; filter?: (row: T) => boolean }
): { items: T[]; next: string | null } {
	let start = 0;
	if (after) {
		let end = rows.length;
		while (start < end) {
			const mid = (start + end) >>> 1;
			if (compareNewestFirst(rows[mid], after) <= 0) start = mid + 1;
			else end = mid;
		}
	}

	const items: T[] = [];
	for (let i = start; i < rows.length; i++) {
		if (filter && !filter(rows[i])) continue;
		// one more match exists, so there is a next page
		if (items.length === limit) return { items, next: encodeCursor(items[limit - 1]) };
		items.push(rows[i]);
	}

	return { items, next: null };
}
