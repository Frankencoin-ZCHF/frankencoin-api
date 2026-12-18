/**
 * Which alerts were already sent. An alert is identified by what it is about, not by when it was seen, so a
 * re-index, a reorg, a restart or a chain that catches up late neither repeats nor swallows one.
 */

/** Alerts that became due longer ago than this are not sent anymore */
export const LOOKBACK_SECONDS = 24 * 3600;

export type Alert = {
	/** stable across re-indexing, e.g. `bid:1:0xposition:3:1` */
	id: string;
	/** when it became due, unix seconds */
	at: number;
};

export type LedgerState = {
	/** alerts due before this are ignored, set on the very first run */
	since: number;
	sent: Record<string, number>;
};

export class AlertLedger {
	private state: LedgerState;
	private dirty = false;

	constructor(now: number, state?: LedgerState) {
		this.state = state ?? { since: now, sent: {} };
		this.dirty = !state;
	}

	/** The alerts that are due, not yet sent and not too old, oldest first. They count as sent from now on. */
	claim<T extends Alert>(alerts: T[], now: number): T[] {
		const from = Math.max(this.state.since, now - LOOKBACK_SECONDS);
		const due: T[] = [];

		for (const alert of [...alerts].sort((a, b) => a.at - b.at)) {
			if (alert.at < from || alert.at > now || this.state.sent[alert.id] !== undefined) continue;
			this.state.sent[alert.id] = alert.at;
			this.dirty = true;
			due.push(alert);
		}

		return due;
	}

	/** The state if it changed since the last call, without entries that can never be claimed again */
	takeChanges(now: number): LedgerState | undefined {
		if (!this.dirty) return undefined;
		this.dirty = false;

		for (const [id, at] of Object.entries(this.state.sent)) {
			if (at < now - LOOKBACK_SECONDS) delete this.state.sent[id];
		}

		return this.state;
	}
}
