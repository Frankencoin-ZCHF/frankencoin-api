import { Injectable } from '@nestjs/common';
import { IndexerClient } from 'core/indexer/indexer.client';
import { TtlCache } from 'utils/ttl-cache';
import { SavingsReferrerAccount, SavingsReferrerEarning } from './savings.referrer.types';

const TTL_MS = 60 * 1000;

@Injectable()
export class SavingsReferrerService {
	private readonly accountsCache = new TtlCache<SavingsReferrerAccount[]>(TTL_MS);
	private readonly earningsCache = new TtlCache<SavingsReferrerEarning[]>(TTL_MS);

	constructor(private readonly indexer: IndexerClient) {}

	/** accounts that currently save through this referrer, biggest first */
	getAccounts(referrer: string): Promise<SavingsReferrerAccount[]> {
		return this.accountsCache.getOrCompute(referrer, async () => {
			const rows = await this.indexer.all('savingsReferrerMappings', {
				where: { referrer, balance_gt: '0' },
				orderBy: 'balance',
				orderDirection: 'desc',
			});
			return rows.map((r) => ({ ...r, created: Number(r.created), updated: Number(r.updated) }));
		});
	}

	/** what each account has earned the referrer, biggest first */
	getEarnings(referrer: string): Promise<SavingsReferrerEarning[]> {
		return this.earningsCache.getOrCompute(referrer, async () => {
			const rows = await this.indexer.all('savingsReferrerEarningss', {
				where: { referrer, earnings_gt: '0' },
				orderBy: 'earnings',
				orderDirection: 'desc',
			});
			return rows.map((r) => ({ ...r, created: Number(r.created), updated: Number(r.updated) }));
		});
	}
}
