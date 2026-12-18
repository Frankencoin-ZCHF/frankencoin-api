import { Address, Hash } from 'viem';

export const CHALLENGE_STATUS = ['Active', 'Success'] as const;
export type ChallengeStatus = (typeof CHALLENGE_STATUS)[number];
export type BidType = 'Averted' | 'Succeeded';

/** averting: bids avert at the liquidation price, auction: price declines to zero */
export type ChallengePhase = 'averting' | 'auction' | 'expired';

export type ChallengeFilter = {
	chainId?: number;
	position?: Address;
	challenger?: Address;
	status?: ChallengeStatus;
};

export type BidFilter = {
	chainId?: number;
	position?: Address;
	number?: number;
	bidder?: Address;
};

export type ChallengeQuery = {
	chainId: number;
	position: Address;
	number: number;
	version: 1 | 2;
	txHash: Hash;
	challenger: Address;
	start: number;
	created: number;
	duration: number;
	size: string;
	liqPrice: string;
	bids: number;
	filledSize: string;
	acquiredCollateral: string;
	status: ChallengeStatus;
	// of an active challenge, at the time of the request
	phase: ChallengePhase | null;
	currentPrice: string | null;
};

export type BidQuery = {
	chainId: number;
	position: Address;
	number: number;
	numberBid: number;
	version: 1 | 2;
	txHash: Hash;
	bidder: Address;
	created: number;
	bidType: BidType;
	bid: string;
	price: string;
	filledSize: string;
	acquiredCollateral: string;
	challengeSize: string;
};
