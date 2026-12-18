export type TransferReferenceQuery = {
	chainId: number;
	/** running number per chain */
	count: number;
	created: number;
	txHash: string;
	sender: string;
	from: string;
	to: string;
	amount: string;
	reference: string;
	/** CCIP chain selector of the target, '0' for a transfer on the same chain */
	targetChain: string;
};

export type TransferReferenceFilter = {
	chainId?: number;
	from?: string;
	to?: string;
	/** exact match */
	reference?: string;
	/** unix seconds, inclusive */
	start?: number;
	/** unix seconds, exclusive */
	end?: number;
};

export type ApiTransferReferencePage = {
	items: TransferReferenceQuery[];
	next: string | null;
};
