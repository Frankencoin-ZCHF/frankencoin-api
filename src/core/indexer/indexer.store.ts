import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { IndexerClient } from './indexer.client';
import { DATASETS, ReplicatedTable } from './indexer.datasets';
import { IndexerTables, SyncStateRow } from './indexer.types';

/** How long the indexer may hold a `/state` request until it reports a change, in seconds */
const LONG_POLL_SECONDS = 30;
/**
 * Least time between the start of two `/state` requests. Limits the rate when the indexer answers at once:
 * an indexer without long polling, or a state that changes all the time.
 */
const MIN_INTERVAL_MS = 1_000;
/** A backfilling or unreachable indexer is checked less often */
const IDLE_INTERVAL_MS = 5_000;

type Snapshot = {
	rows: any[];
	/** state of the watched domains when the load started, undefined: has to be loaded again */
	signature?: string;
	/** increases only when the rows actually changed */
	version: number;
	fingerprint: string;
	updatedAt: number;
	error?: string;
};

export type ChangeListener = (changed: ReadonlySet<ReplicatedTable>) => void | Promise<void>;

/**
 * In memory replica of the indexer tables. A table is loaded again only when the indexer reports a change
 * in one of its domains. A failed load keeps the last snapshot and is retried with the next check.
 */
@Injectable()
export class IndexerStore implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(IndexerStore.name);
	private readonly snapshots = new Map<ReplicatedTable, Snapshot>();
	private readonly derived = new Map<string, { versions: string; value: unknown }>();
	private readonly listeners: ChangeListener[] = [];
	private versions = new Map<string, bigint>();
	private stateRows: SyncStateRow[] = [];
	private checkedAt = 0;
	private running: Promise<boolean> | undefined;
	private again = false;
	private readonly stopped = new AbortController();

	constructor(private readonly client: IndexerClient) {}

	onModuleInit() {
		void this.run();
	}

	onModuleDestroy() {
		this.stopped.abort();
	}

	/** Long polls the indexer state until the module is destroyed. */
	private async run() {
		const signal = this.stopped.signal;
		while (!signal.aborted) {
			const started = Date.now();
			const ready = await this.sync(LONG_POLL_SECONDS);
			await sleep(started + (ready ? MIN_INTERVAL_MS : IDLE_INTERVAL_MS) - Date.now(), signal);
		}
	}

	/** Snapshot of a table, do not modify. Answers 503 until the first load is complete. */
	rows<T extends ReplicatedTable>(table: T): readonly IndexerTables[T][] {
		const snapshot = this.snapshots.get(table);
		if (!snapshot) throw new ServiceUnavailableException(`${table} is not loaded yet`);
		return snapshot.rows;
	}

	isLoaded(...tables: ReplicatedTable[]): boolean {
		return tables.every((t) => this.snapshots.has(t));
	}

	/** A value computed from tables, computed again only after one of them changed. */
	derive<V>(name: string, tables: ReplicatedTable[], compute: () => V): V {
		tables.forEach((t) => this.rows(t));
		const versions = tables.map((t) => this.snapshots.get(t).version).join(',');

		const cached = this.derived.get(name);
		if (cached?.versions === versions) return cached.value as V;

		const value = compute();
		this.derived.set(name, { versions, value });
		return value;
	}

	/** Called after every check that changed at least one table. */
	onChange(listener: ChangeListener) {
		this.listeners.push(listener);
	}

	status() {
		return {
			url: this.client.url,
			backup: this.client.isBackup,
			checkedAt: this.checkedAt,
			chains: this.stateRows,
			tables: Object.keys(DATASETS).map((table) => {
				const s = this.snapshots.get(table as ReplicatedTable);
				return {
					table,
					rows: s?.rows.length ?? 0,
					loaded: !!s,
					stale: !!s && s.signature === undefined,
					updatedAt: s?.updatedAt ?? 0,
					error: s?.error,
				};
			}),
		};
	}

	/**
	 * Checks the indexer state and loads what changed. With `waitSeconds` it waits that long for a change first.
	 * Never runs twice at once. False if no indexer was ready or the check failed.
	 */
	sync(waitSeconds = 0): Promise<boolean> {
		if (this.running) {
			this.again = true;
			return this.running;
		}

		this.running = (async () => {
			let ready: boolean;
			do {
				this.again = false;
				ready = await this.check(waitSeconds).catch((error) => {
					if (!this.stopped.signal.aborted) this.logger.warn(`Indexer check failed: ${error?.message ?? error}`);
					return false;
				});
			} while (this.again);
			return ready;
		})().finally(() => (this.running = undefined));

		return this.running;
	}

	private async check(waitSeconds: number): Promise<boolean> {
		const { ready, switched } = await this.client.selectSource();
		// a backfilling indexer holds only part of the history
		if (!ready) return false;

		const state = await this.client.state(waitSeconds, this.stopped.signal);
		const versions = new Map(state.map((r) => [`${r.chainId}:${r.domain}`, BigInt(r.version)]));
		// a new deployment or a reorg: rows may have disappeared, so nothing can be appended to
		const rewound = [...this.versions].some(([key, version]) => (versions.get(key) ?? 0n) < version);
		if (switched || rewound) this.reset(switched ? 'source changed' : 'state moved backwards');

		this.versions = versions;
		this.stateRows = state;
		this.checkedAt = Date.now();

		const stale = (Object.keys(DATASETS) as ReplicatedTable[])
			.map((table) => ({ table, signature: signatureOf(table, state) }))
			.filter(({ table, signature }) => this.snapshots.get(table)?.signature !== signature);

		const changed = new Set<ReplicatedTable>();
		await Promise.all(
			stale.map(async ({ table, signature }) => {
				if (await this.load(table, signature)) changed.add(table);
			})
		);

		if (changed.size === 0) return true;
		for (const listener of this.listeners) {
			try {
				await listener(changed);
			} catch (error) {
				this.logger.error(`Change listener failed: ${error?.message ?? error}`);
			}
		}
		return true;
	}

	private reset(reason: string) {
		this.logger.warn(`Reloading all tables: ${reason}`);
		// the old snapshots are served until the new ones are complete, but are no longer appended to
		for (const snapshot of this.snapshots.values()) {
			snapshot.signature = undefined;
			snapshot.fingerprint = '';
		}
	}

	/** True if the rows changed */
	private async load(table: ReplicatedTable, signature: string): Promise<boolean> {
		const previous = this.snapshots.get(table);
		const append = (DATASETS[table] as { append?: any }).append;

		try {
			const incremental = append && previous && previous.fingerprint !== '';
			const rows = incremental
				? merge(
						previous.rows,
						await this.client.all(table, { where: cursorFilter(previous.rows, append, this.stateRows) }),
						append.key
					)
				: await this.client.all(table);

			const fingerprint = JSON.stringify(rows);
			const changed = fingerprint !== previous?.fingerprint;

			this.snapshots.set(table, {
				rows: changed ? rows : previous.rows,
				signature,
				fingerprint,
				version: (previous?.version ?? 0) + (changed ? 1 : 0),
				updatedAt: changed ? Date.now() : previous.updatedAt,
			});
			return changed;
		} catch (error) {
			const message = error?.message ?? String(error);
			this.logger.warn(`Loading ${table} failed: ${message}`);
			if (previous) previous.error = message;
			return false;
		}
	}
}

function signatureOf(table: ReplicatedTable, state: SyncStateRow[]): string {
	const domains: readonly string[] | '*' = DATASETS[table].domains;
	return state
		.filter((r) => domains === '*' || domains.includes(r.domain))
		.map((r) => `${r.chainId}:${r.domain}:${r.version}:${r.blockHash}`)
		.sort()
		.join('|');
}

/** Rows newer than what is held, per chain. Chains without rows are loaded in full. */
function cursorFilter(rows: any[], append: { cursor: string; overlap: bigint }, state: SyncStateRow[]) {
	const newest = new Map<number, bigint>();
	for (const row of rows) {
		const value = BigInt(row[append.cursor]);
		if (value > (newest.get(row.chainId) ?? -1n)) newest.set(row.chainId, value);
	}

	const chains = new Set([...newest.keys(), ...state.map((r) => r.chainId)]);
	return {
		OR: [...chains].map((chainId) => {
			const from = (newest.get(chainId) ?? 0n) - append.overlap;
			return { chainId, [`${append.cursor}_gte`]: String(from > 0n ? from : 0n) };
		}),
	};
}

function merge<R>(held: R[], fetched: R[], key: (row: R) => string): R[] {
	const rows = new Map(held.map((row) => [key(row), row]));
	for (const row of fetched) rows.set(key(row), row);
	return [...rows.values()];
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
	if (ms <= 0 || signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener('abort', done);
	});
}
