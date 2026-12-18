import { ChainId } from '@frankencoin/zchf';
import { Injectable } from '@nestjs/common';
import { IndexerStore } from 'core/indexer/indexer.store';
import { Address } from 'viem';
import { MinterQuery } from './ecosystem.minter.types';

@Injectable()
export class EcosystemMinterService {
	constructor(private readonly store: IndexerStore) {}

	/** All minter proposals, newest first. Answers 503 until loaded. */
	getMinters(chainId?: number): MinterQuery[] {
		const minters = this.store.derive('ecosystem.minters', ['frankencoinMinters'], () =>
			this.store
				.rows('frankencoinMinters')
				.map(
					(m): MinterQuery => ({
						chainId: m.chainId as ChainId,
						txHash: m.txHash,
						minter: m.minter as Address,
						applicationPeriod: Number(m.applicationPeriod),
						applicationFee: m.applicationFee,
						applyMessage: m.applyMessage,
						applyDate: Number(m.applyDate),
						suggestor: m.suggestor as Address,
						denyMessage: m.denyMessage,
						denyDate: m.denyDate === null ? null : Number(m.denyDate),
						denyTxHash: m.denyTxHash,
						vetor: m.vetor as Address | null,
					})
				)
				.sort((a, b) => b.applyDate - a.applyDate)
		);

		return chainId === undefined ? minters : minters.filter((m) => m.chainId === chainId);
	}
}
