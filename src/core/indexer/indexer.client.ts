import { Injectable, Logger } from '@nestjs/common';
import { CONFIG } from 'app.config';
import { INDEXER_COLUMNS, IndexerTable, IndexerTables, SyncStateRow } from './indexer.types';

const PAGE_SIZE = 1000; // Ponder's maximum
const MAX_PAGES = 1000;
const TIMEOUT_MS = 20_000;

export type QueryArgs = {
	where?: Record<string, unknown>;
	orderBy?: string;
	orderDirection?: 'asc' | 'desc';
};

export type Page<T extends IndexerTable> = { items: IndexerTables[T][]; endCursor: string | null; hasNextPage: boolean };

/** All access to the indexer: GraphQL and the change state. */
@Injectable()
export class IndexerClient {
	private readonly logger = new Logger(IndexerClient.name);
	private readonly sources = [CONFIG.indexer, CONFIG.backupIndexer].filter(Boolean).map((url) => url.replace(/\/+$/, ''));
	private current = 0;
	private stateCache: { url: string; etag: string; rows: SyncStateRow[] } | undefined;

	get url(): string {
		return this.sources[this.current];
	}

	get isBackup(): boolean {
		return this.current > 0;
	}

	/**
	 * Uses the first source that has finished its backfill. `ready`: such a source was found,
	 * otherwise the current one is kept. `switched`: the source changed.
	 */
	async selectSource(): Promise<{ ready: boolean; switched: boolean }> {
		for (const [index, url] of this.sources.entries()) {
			if (!(await this.isReady(url))) continue;
			if (index === this.current) return { ready: true, switched: false };

			this.logger.warn(`Switching indexer to ${url}`);
			this.current = index;
			return { ready: true, switched: true };
		}
		return { ready: false, switched: false };
	}

	private async isReady(url: string): Promise<boolean> {
		try {
			const response = await fetch(`${url}/ready`, { signal: AbortSignal.timeout(5_000) });
			return response.ok;
		} catch {
			return false;
		}
	}

	/**
	 * Change markers per chain and domain, unchanged state is answered with 304. With `waitSeconds` the indexer
	 * holds the request until the state differs from the last response, or until the time is up (long polling).
	 * An indexer without long polling answers at once.
	 */
	async state(waitSeconds = 0, signal?: AbortSignal): Promise<SyncStateRow[]> {
		const url = this.url;
		const cached = this.stateCache?.url === url && this.stateCache.etag ? this.stateCache : undefined;
		const query = cached && waitSeconds > 0 ? `?since=${encodeURIComponent(cached.etag)}&wait=${waitSeconds}` : '';
		const timeout = AbortSignal.timeout(TIMEOUT_MS + (query ? waitSeconds * 1000 : 0));
		const response = await fetch(`${url}/state${query}`, {
			headers: cached ? { 'if-none-match': cached.etag } : {},
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});

		if (response.status === 304 && cached) return cached.rows;
		if (!response.ok) throw new Error(`/state answered ${response.status}`);

		const rows = (await response.json()) as SyncStateRow[];
		this.stateCache = { url, etag: response.headers.get('etag') ?? '', rows };
		return rows;
	}

	/** One page of a table. `columns` defaults to all. */
	async page<T extends IndexerTable>(table: T, args: QueryArgs & { limit?: number; after?: string | null } = {}): Promise<Page<T>> {
		const query = `query ($where: ${filterName(table)}, $orderBy: String, $orderDirection: String, $limit: Int, $after: String) {
			${table}(where: $where, orderBy: $orderBy, orderDirection: $orderDirection, limit: $limit, after: $after) {
				items { ${INDEXER_COLUMNS[table].join(' ')} }
				pageInfo { endCursor hasNextPage }
			}
		}`;

		const response = await fetch(this.url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ query, variables: { ...args, limit: args.limit ?? PAGE_SIZE } }),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const body = (await response.json().catch(() => undefined)) as any;

		if (!response.ok || !body?.data?.[table] || body.errors) {
			throw new Error(`query ${table} failed (${response.status}): ${body?.errors?.[0]?.message ?? 'no data'}`);
		}

		const { items, pageInfo } = body.data[table];
		return { items, endCursor: pageInfo.endCursor, hasNextPage: pageInfo.hasNextPage };
	}

	/** Every matching row. Never returns a partial result: a failed page fails the whole read. */
	async all<T extends IndexerTable>(table: T, args: QueryArgs = {}): Promise<IndexerTables[T][]> {
		const rows: IndexerTables[T][] = [];
		let after: string | null = null;

		for (let i = 0; i < MAX_PAGES; i++) {
			const page: Page<T> = await this.page(table, { ...args, after });
			rows.push(...page.items);
			if (!page.hasNextPage) return rows;
			after = page.endCursor;
		}

		throw new Error(`query ${table} exceeded ${MAX_PAGES} pages`);
	}
}

/** GraphQL filter type of a table, e.g. `positions` -> `PositionFilter` */
function filterName(table: string): string {
	const row = table.replace(/s$/, '');
	return `${row[0].toUpperCase()}${row.slice(1)}Filter`;
}
