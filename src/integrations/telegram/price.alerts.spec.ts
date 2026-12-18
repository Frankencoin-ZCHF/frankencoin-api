jest.mock('./messages/PositionPrice.message', () => ({
	PositionPriceWarning: () => 'warning',
	PositionPriceAlert: () => 'alert',
	PositionPriceLowest: () => 'lowest',
}));

import { priceAlert } from './price.alerts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
// liquidation price 100 ZCHF for a token with 18 decimals
const position = { price: String(100n * 10n ** 18n), collateralDecimals: 18 } as any;
const at = (chf: number) => ({ price: { chf } }) as any;

describe('priceAlert', () => {
	it('warns, alerts or reports undercollateralization by the distance to the liquidation price', () => {
		expect(priceAlert(position, at(120), 0, undefined, NOW).alert).toBeUndefined();
		expect(priceAlert(position, at(108), 0, undefined, NOW).alert.message).toBe('warning');
		expect(priceAlert(position, at(103), 0, undefined, NOW).alert.message).toBe('alert');
		expect(priceAlert(position, at(99), 0, undefined, NOW).alert).toEqual({ message: 'lowest', governance: true });
	});

	it('repeats an undercollateralized alert only if the price fell further', () => {
		const first = priceAlert(position, at(99), 0, undefined, NOW);
		expect(priceAlert(position, at(98.5), 0, first.state, NOW + 3 * HOUR).alert).toBeUndefined();
		expect(priceAlert(position, at(90), 0, first.state, NOW + 3 * HOUR).alert).toBeDefined();
		expect(priceAlert(position, at(90), 0, first.state, NOW + HOUR).alert).toBeUndefined();
	});
});
