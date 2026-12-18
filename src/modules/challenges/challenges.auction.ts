import { ChallengePhase } from './challenges.types';

export type Auction = {
	version: number;
	start: number; // of the challenge
	period: number; // challenge period of the position
	expiration: number; // of the position
	liqPrice: bigint;
};

/**
 * The hub's `price()`: the liquidation price during the first phase, then declining linearly to zero.
 * The first phase of a V1 challenge ends at the expiration of the position at the latest.
 */
export function auctionState({ version, start, period, expiration, liqPrice }: Auction, now: number) {
	const firstPhase = version === 1 ? Math.min(Math.max(expiration - start, 0), period) : period;
	const elapsed = now - (start + firstPhase);

	let phase: ChallengePhase = 'auction';
	let price = 0n;

	if (elapsed <= 0) {
		phase = 'averting';
		price = liqPrice;
	} else if (elapsed >= period) {
		phase = 'expired';
	} else {
		// same order of operations as the contract
		price = (liqPrice / BigInt(period)) * BigInt(period - elapsed);
	}

	return { phase, price };
}
