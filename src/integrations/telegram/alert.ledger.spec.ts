import { AlertLedger, LOOKBACK_SECONDS } from './alert.ledger';

const NOW = 1_800_000_000;

describe('AlertLedger', () => {
	it('sends nothing that happened before the very first run', () => {
		const ledger = new AlertLedger(NOW);
		expect(ledger.claim([{ id: 'old', at: NOW - 10 }], NOW)).toEqual([]);
		expect(ledger.claim([{ id: 'new', at: NOW + 5 }], NOW + 10)).toEqual([{ id: 'new', at: NOW + 5 }]);
	});

	it('sends an alert once, also after a restart', () => {
		const ledger = new AlertLedger(NOW);
		ledger.claim([{ id: 'a', at: NOW }], NOW);

		const restored = new AlertLedger(NOW + 100, JSON.parse(JSON.stringify(ledger.takeChanges(NOW))));
		expect(restored.claim([{ id: 'a', at: NOW }], NOW + 100)).toEqual([]);
	});

	it('sends what became due while the API was down, oldest first', () => {
		const restored = new AlertLedger(NOW + 600, { since: NOW, sent: {} });
		const alerts = [
			{ id: 'b', at: NOW + 500 },
			{ id: 'a', at: NOW + 100 },
		];
		expect(restored.claim(alerts, NOW + 600).map((a) => a.id)).toEqual(['a', 'b']);
	});

	it('holds back alerts that are not due yet and drops stale ones', () => {
		const ledger = new AlertLedger(NOW);
		expect(ledger.claim([{ id: 'later', at: NOW + 50 }], NOW)).toEqual([]);
		expect(ledger.claim([{ id: 'later', at: NOW + 50 }], NOW + LOOKBACK_SECONDS + 100)).toEqual([]);
	});

	it('forgets entries that can never be claimed again', () => {
		const ledger = new AlertLedger(NOW);
		ledger.claim([{ id: 'a', at: NOW }], NOW);
		ledger.takeChanges(NOW);
		ledger.claim([{ id: 'b', at: NOW + LOOKBACK_SECONDS * 2 }], NOW + LOOKBACK_SECONDS * 2);
		expect(Object.keys(ledger.takeChanges(NOW + LOOKBACK_SECONDS * 2).sent)).toEqual(['b']);
	});
});
