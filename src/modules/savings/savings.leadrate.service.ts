import { Injectable } from '@nestjs/common';
import { ADDRESS } from '@frankencoin/zchf';
import { base, mainnet } from 'viem/chains';
import { IndexerStore } from 'core/indexer/indexer.store';
import { normalizeAddress } from 'utils/format';
import { leadrateModules } from './savings.leadrate.status';
import { LeadrateModule, LeadrateProposedQuery, LeadrateRateQuery } from './savings.leadrate.types';

@Injectable()
export class SavingsLeadrateService {
	constructor(private readonly store: IndexerStore) {}

	/** all approved rates, newest first */
	getRates(): LeadrateRateQuery[] {
		return this.store.derive('savings.leadrate.rates', ['leadrateRateChangeds'], () =>
			this.store
				.rows('leadrateRateChangeds')
				.map((r) => ({ ...r, created: Number(r.created), count: Number(r.count), blockheight: Number(r.blockheight) }))
				.sort((a, b) => b.created - a.created || b.count - a.count)
		);
	}

	/** all proposals, newest first */
	getProposals(): LeadrateProposedQuery[] {
		return this.store.derive('savings.leadrate.proposals', ['leadRateProposeds'], () =>
			this.store
				.rows('leadRateProposeds')
				.map((r) => ({ ...r, created: Number(r.created), count: Number(r.count), blockheight: Number(r.blockheight) }))
				.sort((a, b) => b.created - a.created || b.count - a.count)
		);
	}

	/** current rate and latest proposal per module */
	getModules(): LeadrateModule[] {
		const synced = {
			source: { chainId: mainnet.id, module: normalizeAddress(ADDRESS[mainnet.id].savingsReferral) },
			target: { chainId: base.id, module: normalizeAddress(ADDRESS[base.id].ccipBridgedSavings) },
		};
		// not cached: pending depends on the time
		return leadrateModules(this.getRates(), this.getProposals(), synced, Date.now());
	}
}
