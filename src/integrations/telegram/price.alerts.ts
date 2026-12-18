import { formatUnits } from 'viem';
import { PositionQuery } from 'modules/positions/positions.types';
import { PriceQuery } from 'modules/prices/prices.types';
import { PositionPriceAlert, PositionPriceLowest, PositionPriceWarning } from './messages/PositionPrice.message';
import { PositionPriceAlertState } from './telegram.types';

const THRES_LOWEST = 1;
const THRES_ALERT = 1.05;
const THRES_WARN = 1.1;
const DELAY_LOWEST = 2 * 60 * 60 * 1000;
const DELAY_ALERT = 24 * 60 * 60 * 1000;
const DELAY_WARNING = 48 * 60 * 60 * 1000;

export type PriceAlert = {
	message: string;
	/** also tell the governance subscribers */
	governance: boolean;
};

/**
 * The warning a position is due for at this market price, if any, with the new cooldown state.
 * `state` of undefined means nothing was sent yet. `now` in milliseconds.
 */
export function priceAlert(
	position: PositionQuery,
	price: PriceQuery,
	challengedPct: number,
	state: PositionPriceAlertState | undefined,
	now: number
): { state: PositionPriceAlertState; alert?: PriceAlert } {
	const last = { ...(state ?? { alertTimestamp: 0, warningTimestamp: 0, lowestTimestamp: 0, lowestPrice: 0 }) };
	const liqPrice = parseFloat(formatUnits(BigInt(position.price), 36 - position.collateralDecimals));
	const market = price.price.chf;
	let alert: PriceAlert | undefined;

	if (market < liqPrice * THRES_LOWEST) {
		if (last.lowestTimestamp + DELAY_LOWEST < now) {
			// repeated only if the price fell further
			if (last.lowestPrice === 0 || last.lowestPrice * 0.98 > market) {
				alert = { message: PositionPriceLowest(position, price, last, challengedPct), governance: true };
				last.lowestPrice = market;
			}
			last.lowestTimestamp = now;
		}
	} else if (market < liqPrice * THRES_ALERT) {
		if (last.alertTimestamp + DELAY_ALERT < now) {
			alert = { message: PositionPriceAlert(position, price, last, challengedPct), governance: false };
			last.alertTimestamp = now;
		}
	} else if (market < liqPrice * THRES_WARN) {
		if (last.warningTimestamp + DELAY_WARNING < now) {
			alert = { message: PositionPriceWarning(position, price, last), governance: false };
			last.warningTimestamp = now;
		}
	}

	if (market > liqPrice * THRES_ALERT && last.lowestTimestamp > 0) {
		last.lowestTimestamp = 0;
		last.lowestPrice = 0;
	}

	return { state: last, alert };
}
