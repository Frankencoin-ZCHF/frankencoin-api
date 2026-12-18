import { Injectable } from '@nestjs/common';
import { IndexerStore } from 'core/indexer/indexer.store';
import { compareNewestFirst, LogKey, pageNewestFirst } from './transfer.cursor';
import { ApiTransferReferencePage, TransferReferenceFilter, TransferReferenceQuery } from './transfer.reference.types';

@Injectable()
export class TransferReferenceService {
	constructor(private readonly store: IndexerStore) {}

	/** every reference, newest first */
	getReferences(): TransferReferenceQuery[] {
		return this.store.derive('transfer.references', ['transferReferences'], () =>
			this.store
				.rows('transferReferences')
				.map((r) => ({
					chainId: r.chainId,
					count: Number(r.count),
					created: Number(r.created),
					txHash: r.txHash,
					sender: r.sender,
					from: r.from,
					to: r.to,
					amount: r.amount,
					reference: r.reference,
					targetChain: r.targetChain,
				}))
				.sort(compareNewestFirst)
		);
	}

	getPage(filter: TransferReferenceFilter, limit: number, after?: LogKey): ApiTransferReferencePage {
		const { chainId, from, to, reference, start, end } = filter;

		return pageNewestFirst(this.getReferences(), {
			limit,
			after,
			filter: (r) =>
				(chainId === undefined || r.chainId === chainId) &&
				(from === undefined || r.from === from) &&
				(to === undefined || r.to === to) &&
				(reference === undefined || r.reference === reference) &&
				(start === undefined || r.created >= start) &&
				(end === undefined || r.created < end),
		});
	}

	getByCount(chainId: number, count: number): TransferReferenceQuery | undefined {
		return this.getReferences().find((r) => r.chainId === chainId && r.count === count);
	}
}
