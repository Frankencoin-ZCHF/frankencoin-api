jest.mock('app.config', () => ({ CONFIG: { indexer: 'http://indexer', backupIndexer: null } }));

import { IndexerStore } from './indexer.store';

const state = (versions: Record<string, number>) =>
	Object.entries(versions).map(([domain, version]) => ({ chainId: 1, domain, version: String(version), blockHash: `h${version}` }));

function setup() {
	const tables: Record<string, any[]> = {
		positions: [{ position: 'a' }],
		frankencoinProfitLosss: [{ chainId: 1, count: '500' }],
	};
	const client = {
		url: 'http://indexer',
		isBackup: false,
		versions: { positions: 1, minters: 1 } as Record<string, number>,
		selectSource: jest.fn().mockResolvedValue({ ready: true, switched: false }),
		state: jest.fn(async () => state(client.versions) as any),
		all: jest.fn(async (table: string, _args?: any) => [...(tables[table] ?? [])]),
	};
	const store = new IndexerStore(client as any);
	const loaded = () => client.all.mock.calls.map(([table]) => table);
	return { client, tables, store, loaded };
}

describe('IndexerStore', () => {
	it('answers 503 until a table is loaded', () => {
		expect(() => setup().store.rows('positions')).toThrow('positions is not loaded yet');
	});

	it('loads again only the tables of a changed domain', async () => {
		const { client, store, loaded } = setup();
		await store.sync();
		client.all.mockClear();

		await store.sync();
		expect(loaded()).toEqual([]);

		client.versions.positions = 2;
		await store.sync();
		expect(loaded()).toContain('positions');
		expect(loaded()).not.toContain('frankencoinMinters');
	});

	it('computes a derived value again only when the rows changed', async () => {
		const { client, tables, store } = setup();
		await store.sync();
		const compute = jest.fn(() => store.rows('positions').length);

		expect(store.derive('n', ['positions'], compute)).toBe(1);
		client.versions.positions = 2;
		await store.sync();
		store.derive('n', ['positions'], compute);
		expect(compute).toHaveBeenCalledTimes(1);

		tables.positions.push({ position: 'b' });
		client.versions.positions = 3;
		await store.sync();
		expect(store.derive('n', ['positions'], compute)).toBe(2);
	});

	it('appends new rows of a history and reloads it after the state moved back', async () => {
		const { client, tables, store } = setup();
		await store.sync();

		tables.frankencoinProfitLosss = [{ chainId: 1, count: '501' }];
		client.versions.minters = 2;
		await store.sync();
		expect(store.rows('frankencoinProfitLosss')).toHaveLength(2);
		const [, args] = client.all.mock.calls.filter(([t]) => t === 'frankencoinProfitLosss').at(-1);
		expect(args).toEqual({ where: { OR: [{ chainId: 1, count_gte: '400' }] } });

		client.versions.minters = 1; // new deployment
		await store.sync();
		expect(store.rows('frankencoinProfitLosss')).toEqual([{ chainId: 1, count: '501' }]);
	});

	it('waits for a change only when asked to, and not while no indexer is ready', async () => {
		const { client, store } = setup();
		expect(await store.sync(30)).toBe(true);
		expect(client.state).toHaveBeenLastCalledWith(30, expect.any(AbortSignal));

		client.selectSource.mockResolvedValue({ ready: false, switched: false });
		client.state.mockClear();
		expect(await store.sync(30)).toBe(false);
		expect(client.state).not.toHaveBeenCalled();
	});

	it('keeps the last rows if a load fails and tries again', async () => {
		const { client, tables, store } = setup();
		await store.sync();

		client.all.mockRejectedValue(new Error('down'));
		client.versions.positions = 2;
		await store.sync();
		expect(store.rows('positions')).toEqual([{ position: 'a' }]);

		client.all.mockImplementation(async (table: string) => [...(tables[table] ?? [])]);
		tables.positions = [{ position: 'b' }];
		await store.sync();
		expect(store.rows('positions')).toEqual([{ position: 'b' }]);
	});
});
