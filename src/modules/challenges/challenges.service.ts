import { Injectable } from '@nestjs/common';
import { Hash } from 'viem';
import { IndexerStore } from 'core/indexer/indexer.store';
import { normalizeAddress } from 'utils/format';
import { Paginated } from 'modules/positions/positions.types';
import { paginate } from 'modules/positions/positions.utils';
import { auctionState } from './challenges.auction';
import { BidFilter, BidQuery, BidType, ChallengeFilter, ChallengeQuery, ChallengeStatus } from './challenges.types';

@Injectable()
export class ChallengesService {
	constructor(private readonly store: IndexerStore) {}

	/** Newest first. Phase and price of active challenges are those of this moment. */
	getChallenges(filter: ChallengeFilter = {}): ChallengeQuery[] {
		const { chainId, position, challenger, status } = filter;
		const expirations = this.store.derive(
			'challenges.expirations',
			['positions'],
			() => new Map(this.store.rows('positions').map((p) => [`${p.chainId}:${normalizeAddress(p.position)}`, Number(p.expiration)]))
		);
		const now = Math.floor(Date.now() / 1000);

		return this.store
			.rows('challenges')
			.filter(
				(c) =>
					(chainId === undefined || c.chainId === chainId) &&
					(!position || normalizeAddress(c.position) === normalizeAddress(position)) &&
					(!challenger || normalizeAddress(c.challenger) === normalizeAddress(challenger)) &&
					(!status || c.status === status)
			)
			.map((c): ChallengeQuery => {
				const expiration = expirations.get(`${c.chainId}:${normalizeAddress(c.position)}`);
				// without its position the first phase of a V1 challenge is unknown
				const known = c.version !== 1 || expiration !== undefined;
				const state =
					c.status === 'Active' && known
						? auctionState(
								{
									version: c.version,
									start: Number(c.start),
									period: Number(c.duration),
									expiration,
									liqPrice: BigInt(c.liqPrice),
								},
								now
							)
						: undefined;

				return {
					chainId: c.chainId,
					position: normalizeAddress(c.position),
					number: Number(c.number),
					version: c.version as 1 | 2,
					txHash: c.txHash as Hash,
					challenger: normalizeAddress(c.challenger),
					start: Number(c.start),
					created: Number(c.created),
					duration: Number(c.duration),
					size: c.size,
					liqPrice: c.liqPrice,
					bids: Number(c.bids),
					filledSize: c.filledSize,
					acquiredCollateral: c.acquiredCollateral,
					status: c.status as ChallengeStatus,
					phase: state?.phase ?? null,
					currentPrice: state ? state.price.toString() : null,
				};
			})
			.sort((a, b) => b.created - a.created || b.number - a.number);
	}

	/** Newest first */
	private bids(): BidQuery[] {
		return this.store.derive('challenges.bids', ['challengeBids'], () =>
			this.store
				.rows('challengeBids')
				.map(
					(b): BidQuery => ({
						chainId: b.chainId,
						position: normalizeAddress(b.position),
						number: Number(b.number),
						numberBid: Number(b.numberBid),
						version: b.version as 1 | 2,
						txHash: b.txHash as Hash,
						bidder: normalizeAddress(b.bidder),
						created: Number(b.created),
						bidType: b.bidType as BidType,
						bid: b.bid,
						price: b.price,
						filledSize: b.filledSize,
						acquiredCollateral: b.acquiredCollateral,
						challengeSize: b.challengeSize,
					})
				)
				.sort((a, b) => b.created - a.created || b.number - a.number || b.numberBid - a.numberBid)
		);
	}

	getBids(filter: BidFilter = {}, limit?: number, after?: string): Paginated<BidQuery> {
		const { chainId, position, number, bidder } = filter;
		const items = this.bids().filter(
			(b) =>
				(chainId === undefined || b.chainId === chainId) &&
				(!position || b.position === normalizeAddress(position)) &&
				(number === undefined || b.number === number) &&
				(!bidder || b.bidder === normalizeAddress(bidder))
		);
		return paginate(items, (b) => `${b.chainId}:${b.position}:${b.number}:${b.numberBid}`, limit, after);
	}
}
