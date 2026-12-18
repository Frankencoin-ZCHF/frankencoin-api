export type LeadrateRateQuery = {
	chainId: number;
	module: string;
	created: number;
	count: number;
	blockheight: number;
	txHash: string;
	approvedRate: number;
};

export type LeadrateProposedQuery = {
	chainId: number;
	module: string;
	created: number;
	count: number;
	blockheight: number;
	txHash: string;
	proposer: string;
	nextRate: number;
	nextChange: number;
};

export type LeadrateModule = {
	chainId: number;
	module: string;
	/** the latest approved rate */
	rate: LeadrateRateQuery;
	/** the latest proposal */
	proposal: LeadrateProposedQuery | null;
	/** the proposal differs from the approved rate */
	isProposal: boolean;
	/** the veto period of the proposal is still running */
	isPending: boolean;
	/** the savings referral module of mainnet and the module on Base have the same rate, true for all others */
	isSynced: boolean;
	/** there is a proposal that still needs attention */
	open: boolean;
};
