export type SavingsReferrerAccount = {
	chainId: number;
	module: string;
	account: string;
	referrer: string;
	referrerFee: number;
	balance: string;
	created: number;
	updated: number;
};

export type SavingsReferrerEarning = {
	chainId: number;
	module: string;
	account: string;
	referrer: string;
	earnings: string;
	created: number;
	updated: number;
};
