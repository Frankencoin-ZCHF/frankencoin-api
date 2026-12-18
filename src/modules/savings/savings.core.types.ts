export type SavingsModuleStatus = {
	chainId: number;
	module: string;
	updated: number;
	balance: string;
	save: string;
	withdraw: string;
	interest: string;
	rate: number;
	counter: {
		save: number;
		withdraw: number;
		interest: number;
		rateProposed: number;
		rateChanged: number;
	};
};

export type ApiSavingsInfo = {
	modules: SavingsModuleStatus[];
	/** sum over all modules, excluding interest not collected yet */
	totalBalance: string;
	totalInterest: string;
	/** share of the ZCHF supply of all chains that is in savings */
	ratioOfSupply: number;
};

export type SavingsBalance = {
	chainId: number;
	module: string;
	account: string;
	created: number;
	updated: number;
	balance: string;
	save: string;
	withdraw: string;
	interest: string;
	counter: {
		save: number;
		withdraw: number;
		interest: number;
	};
};

export type ApiSavingsAccounts = {
	items: SavingsBalance[];
	next: string | null;
};

export type SavingsActivityQuery = {
	chainId: number;
	module: string;
	account: string;
	created: number;
	blockheight: number;
	count: number;
	txHash: string;
	kind: string;
	amount: string;
	rate: number;
	save: string;
	withdraw: string;
	interest: string;
	balance: string;
};

export type ApiSavingsActivity = {
	items: SavingsActivityQuery[];
	next: string | null;
};

export type SavingsFilter = {
	account?: string;
	chainId?: number;
	module?: string;
};
