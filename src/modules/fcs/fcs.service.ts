import { Injectable, Logger } from '@nestjs/common';
import { ADDRESS, FCSABI } from '@frankencoin/zchf';
import { mainnet } from 'viem/chains';
import { formatFloat, normalizeAddress } from 'utils/format';
import { TtlCache } from 'utils/ttl-cache';
import { VIEM_CONFIG } from 'app.config';
import { IndexerStore } from 'core/indexer/indexer.store';
import { ApiFcsDiscount, ApiFcsFees, ApiFcsInfo } from './fcs.types';

@Injectable()
export class FcsService {
	private readonly logger = new Logger(this.constructor.name);
	private readonly infoCache = new TtlCache<ApiFcsInfo>(60 * 1000, { staleOnError: true });
	private readonly discountCache = new TtlCache<Omit<ApiFcsDiscount, 'recoveryCountdownSeconds'>>(60 * 1000, { staleOnError: true });

	constructor(private readonly store: IndexerStore) {}

	getFcsInfo(): Promise<ApiFcsInfo> {
		return this.infoCache.getOrCompute('info', () => this.fetchFcsInfo());
	}

	async getFcsDiscount(): Promise<ApiFcsDiscount> {
		const discount = await this.discountCache.getOrCompute('discount', () => this.fetchFcsDiscount());
		const recoveryCountdown = discount.redemptionAnchor + discount.recoveryPeriodSeconds - Math.floor(Date.now() / 1000);
		return { ...discount, recoveryCountdownSeconds: Math.max(0, recoveryCountdown) };
	}

	getFcsFees(): ApiFcsFees {
		return this.store.derive('fcs.fees', ['fCSFeeDailys'], () => {
			const days = this.store
				.rows('fCSFeeDailys')
				.map((r) => ({ date: r.date, timestamp: Number(r.timestamp), amount: r.amount, count: Number(r.count) }))
				.sort((a, b) => a.timestamp - b.timestamp);

			return { total: days.reduce((sum, d) => sum + BigInt(d.amount), 0n).toString(), days };
		});
	}

	private async fetchFcsInfo(): Promise<ApiFcsInfo> {
		this.logger.debug('Fetching FcsInfo');

		const chainId = mainnet.id;
		const addr = ADDRESS[chainId].fcs;
		const client = VIEM_CONFIG[chainId];
		const block = await client.getBlock({ blockTag: 'latest' });
		if (block.number == null || block.hash == null) throw new Error('FCS source block unavailable');
		const contract = { address: addr, abi: FCSABI, chainId, blockNumber: block.number } as const;
		let bidStatus: 'available' | 'fallback' = 'available';

		const [ask, bid, totalAssets, totalSupply, isBinding] = await Promise.all([
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'ask' }),
			// bid() divides by (totalSupply + recentRedemptions) and can revert while FCS supply is 0
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'bid' }).catch(() => {
				bidStatus = 'fallback';
				return 0n;
			}),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'totalAssets' }),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'totalSupply' }),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'isBinding' }),
		]);

		return {
			metadata: {
				blockNumber: block.number.toString(),
				blockHash: block.hash,
				blockTimestamp: Number(block.timestamp),
				fetchedAt: new Date().toISOString(),
				readStatus: { bid: bidStatus },
			},
			erc20: {
				name: 'Frankencoin Share',
				symbol: 'FCS',
				decimals: 18,
			},
			chain: {
				chainId,
				address: normalizeAddress(addr),
			},
			token: {
				ask: formatFloat(ask),
				bid: formatFloat(bid),
				totalAssets: formatFloat(totalAssets),
				totalSupply: formatFloat(totalSupply),
				isBinding,
			},
		};
	}

	private async fetchFcsDiscount() {
		this.logger.debug('Fetching FcsDiscount');

		const chainId = mainnet.id;
		const addr = ADDRESS[chainId].fcs;
		const contract = { address: addr, abi: FCSABI, chainId } as const;

		const [discount, recentlyRedeemed, weightedRecentRedemptions, redemptionAnchor, recoveryPeriod] = await Promise.all([
			// same zero-supply revert risk as bid() above (currentDiscount(0) is the marginal discount)
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'currentDiscount', args: [0n] }).catch(() => 10n ** 18n),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'recentlyRedeemed' }),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'weightedRecentRedemptions' }),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'redemptionAnchor' }),
			VIEM_CONFIG[chainId].readContract({ ...contract, functionName: 'RECOVERY_PERIOD' }),
		]);

		return {
			discount: formatFloat(discount),
			recentlyRedeemed: recentlyRedeemed.toString(),
			weightedRecentRedemptions: weightedRecentRedemptions.toString(),
			redemptionAnchor: Number(redemptionAnchor),
			recoveryPeriodSeconds: Number(recoveryPeriod),
		};
	}
}
