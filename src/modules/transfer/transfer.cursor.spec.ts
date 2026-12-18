import { compareNewestFirst, decodeCursor, LogKey, pageNewestFirst } from './transfer.cursor';

const rows: LogKey[] = [
	{ created: 10, chainId: 1, count: 1 },
	{ created: 20, chainId: 10, count: 1 },
	{ created: 20, chainId: 1, count: 2 },
	{ created: 20, chainId: 1, count: 3 },
	{ created: 30, chainId: 100, count: 7 },
].sort(compareNewestFirst);

describe('keyset pages', () => {
	it('walks every row exactly once, also across equal timestamps', () => {
		const seen: LogKey[] = [];
		let after: LogKey | undefined;
		for (;;) {
			const page = pageNewestFirst(rows, { limit: 2, after });
			seen.push(...page.items);
			if (!page.next) break;
			after = decodeCursor(page.next);
		}
		expect(seen).toEqual(rows);
	});

	it('is not shifted by rows that arrive between two pages', () => {
		const first = pageNewestFirst(rows, { limit: 2 });
		const grown = [...rows, { created: 40, chainId: 1, count: 4 }].sort(compareNewestFirst);
		const second = pageNewestFirst(grown, { limit: 2, after: decodeCursor(first.next) });
		expect(second.items).toEqual(rows.slice(2, 4));
	});

	it('has no next page when only filtered rows remain', () => {
		const page = pageNewestFirst(rows, { limit: 1, filter: (r) => r.chainId === 100 });
		expect(page).toEqual({ items: [rows[0]], next: null });
	});

	it('rejects malformed cursors', () => {
		expect(decodeCursor('abc')).toBeUndefined();
		expect(decodeCursor('1-2')).toBeUndefined();
	});
});
