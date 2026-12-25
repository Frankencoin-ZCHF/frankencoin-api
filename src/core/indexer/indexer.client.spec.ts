jest.mock('app.config', () => ({ CONFIG: { indexer: 'http://indexer/', backupIndexer: null } }));

import { IndexerClient } from './indexer.client';

const rows = [{ chainId: 1, domain: 'positions', version: '1', blockHash: '0xa' }];
const ETAG = '"0123456789abcdef0123456789abcdef01234567"';

function respond(status: number, body?: unknown, etag = ETAG) {
	return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { etag } });
}

describe('IndexerClient.state', () => {
	const fetchMock = jest.fn();
	beforeEach(() => {
		fetchMock.mockReset();
		global.fetch = fetchMock as any;
	});

	it('asks for the current state at once when it has seen none', async () => {
		fetchMock.mockResolvedValueOnce(respond(200, rows));
		const client = new IndexerClient();

		expect(await client.state(30)).toEqual(rows);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('http://indexer/state');
		expect(init.headers).toEqual({});
	});

	it('long polls with the ETag of the last response and keeps the rows on 304', async () => {
		fetchMock.mockResolvedValueOnce(respond(200, rows)).mockResolvedValueOnce(respond(304));
		const client = new IndexerClient();
		await client.state(30);

		expect(await client.state(30)).toEqual(rows);
		const [url, init] = fetchMock.mock.calls[1];
		expect(url).toBe(`http://indexer/state?since=${encodeURIComponent(ETAG)}&wait=30`);
		expect(init.headers).toEqual({ 'if-none-match': ETAG });
	});

	it('does not long poll without a wait', async () => {
		fetchMock.mockResolvedValueOnce(respond(200, rows)).mockResolvedValueOnce(respond(304));
		const client = new IndexerClient();
		await client.state();
		await client.state();

		expect(fetchMock.mock.calls[1][0]).toBe('http://indexer/state');
	});
});
