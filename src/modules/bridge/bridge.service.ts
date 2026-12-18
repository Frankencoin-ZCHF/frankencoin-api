import { Injectable } from '@nestjs/common';
import { IndexerStore } from 'core/indexer/indexer.store';
import { ApiCCIPChain, ApiCCIPProposal } from './bridge.types';

const seconds = (value: string | null) => (value === null ? null : Number(value));

/** CCIP admin governance, from the indexer */
@Injectable()
export class BridgeService {
	constructor(private readonly store: IndexerStore) {}

	/** newest first */
	getProposals(): ApiCCIPProposal[] {
		return this.store.derive('bridge.proposals', ['cCIPAdminProposals'], () =>
			this.store
				.rows('cCIPAdminProposals')
				.map((r) => ({
					...r,
					deadline: Number(r.deadline),
					created: Number(r.created),
					deniedAt: seconds(r.deniedAt),
					enactedAt: seconds(r.enactedAt),
				}))
				.sort((a, b) => b.created - a.created)
		);
	}

	getPendingProposals(): ApiCCIPProposal[] {
		return this.getProposals().filter((p) => p.status === 'Pending');
	}

	getDeniedProposals(): ApiCCIPProposal[] {
		return this.getProposals().filter((p) => p.deniedAt !== null);
	}

	getEnactedProposals(): ApiCCIPProposal[] {
		return this.getProposals().filter((p) => p.enactedAt !== null);
	}

	getChains(): ApiCCIPChain[] {
		return this.store.derive('bridge.chains', ['cCIPAdminChains'], () =>
			this.store
				.rows('cCIPAdminChains')
				.map((r) => ({ ...r, rateLimitUpdatedAt: seconds(r.rateLimitUpdatedAt) }))
				.sort((a, b) => a.chainId - b.chainId || a.remoteChainSelector.localeCompare(b.remoteChainSelector))
		);
	}
}
