import { auctionState } from './challenges.auction';

describe('auctionState', () => {
	const auction = { version: 2, start: 1000, period: 100, expiration: 1_000_000, liqPrice: 1000n };

	it('averts at the liquidation price, then declines to zero', () => {
		expect(auctionState(auction, 1100)).toEqual({ phase: 'averting', price: 1000n });
		expect(auctionState(auction, 1125)).toEqual({ phase: 'auction', price: 750n });
		expect(auctionState(auction, 1200)).toEqual({ phase: 'expired', price: 0n });
	});

	it('shortens the first phase of a V1 challenge to the expiration', () => {
		const v1 = { ...auction, version: 1, expiration: 1040 };
		expect(auctionState(v1, 1090)).toEqual({ phase: 'auction', price: 500n });
		expect(auctionState({ ...v1, expiration: 900 }, 1050)).toEqual({ phase: 'auction', price: 500n });
		expect(auctionState({ ...v1, version: 2 }, 1090).phase).toBe('averting');
	});
});
