import { Logger } from '@nestjs/common';

// Shared lazy per-key TTL cache. Nothing runs on a schedule: a value is computed when it is requested and
// missing or older than the TTL, so it does not depend on the indexer-gated update workflow. One instance
// per method, sized by how fast that method's data actually changes.
export class TtlCache<T> {
	private readonly logger = new Logger(TtlCache.name);
	private store = new Map<string, { value: T; expiresAt: number }>();
	private pending = new Map<string, Promise<T>>();

	constructor(
		private readonly ttlMs: number,
		// staleOnError: if a refresh fails, keep serving the last value and retry after another TTL
		private readonly options: { staleOnError?: boolean } = {}
	) {}

	getOrCompute(key: string, compute: () => Promise<T>): Promise<T> {
		const cached = this.store.get(key);
		if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value);

		// concurrent requests for the same key share one computation
		let pending = this.pending.get(key);
		if (!pending) {
			pending = this.refresh(key, compute).finally(() => this.pending.delete(key));
			this.pending.set(key, pending);
		}
		return pending;
	}

	private async refresh(key: string, compute: () => Promise<T>): Promise<T> {
		try {
			const value = await compute();
			this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
			return value;
		} catch (error) {
			const stale = this.store.get(key);
			if (!this.options.staleOnError || !stale) throw error;

			this.logger.warn(`Refresh failed, serving stale value (key: ${key}): ${error?.message ?? error}`);
			stale.expiresAt = Date.now() + this.ttlMs;
			return stale.value;
		}
	}
}
