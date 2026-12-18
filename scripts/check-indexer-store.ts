// Loads every replicated table once from the configured indexer and prints the row counts.
// Usage: CONFIG_INDEXER_URL=https://<indexer> npx ts-node -r tsconfig-paths/register scripts/check-indexer-store.ts
import { IndexerClient } from '../src/core/indexer/indexer.client';
import { IndexerStore } from '../src/core/indexer/indexer.store';

async function main() {
	const store = new IndexerStore(new IndexerClient());
	for (const run of ['full load', 'second check']) {
		const start = Date.now();
		await store.sync();
		console.log(`${run}: ${Date.now() - start} ms`);
	}

	const status = store.status();
	for (const t of status.tables) console.log(t.table.padEnd(28), String(t.rows).padStart(7), t.loaded ? '' : 'NOT LOADED', t.error ?? '');
	process.exit(status.tables.every((t) => t.loaded && !t.error) ? 0 : 1);
}

main();
