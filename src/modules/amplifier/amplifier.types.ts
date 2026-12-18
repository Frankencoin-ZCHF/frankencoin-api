// --------------------------------------------------------------------------
// API types
export type AmplifierQuery = {
	chainId: number;
	address: string;
	pool: string;
	zchf: string;
	usd: string;
	usdSymbol: string; // 'USDT' | 'USDC'
	usdDecimals: number;
	zchfIsToken0: boolean;
	expiration: number; // unix seconds
	limit: string; // uint256, 18 decimals
	totalBorrowed: string; // uint256, 18 decimals
	positionCount: number;
	// valuation block (floats, human units)
	zchfAmount: number;
	usdAmount: number;
	usdPerZchf: number;
	poolValueZchf: number;
	avgCollRatio: number; // poolValueZchf / totalBorrowed
	asOf: number; // unix seconds of the valuation reads
};

export type AmplifierPositionQuery = {
	chainId: number;
	position: string;
	amplifier: string;
	owner: string;
	tickLow: number;
	tickHigh: number;
	liquidity: string; // uint128, from live totalLiquidity()
	borrowed: string; // uint256, 18 decimals
	created: number;
	// valued at the current pool price, like /amplifier
	zchfAmount: number;
	usdAmount: number;
};

export type AmplifierActivityQuery = {
	chainId: number;
	txHash: string;
	count: number;
	amplifier: string;
	position: string;
	kind: 'Mint' | 'Burn';
	liquidity: string; // uint128
	token0: string; // uint256, token0 base units
	token1: string; // uint256, token1 base units
	zchf: string; // uint256, 18 decimals (borrowed on Mint / repaid on Burn)
	totalBorrowed: string; // uint256, 18 decimals, amplifier-wide after this event
	sender: string;
	created: number;
	blockheight: number;
};

export type AmplifierFilter = {
	amplifier?: string;
	chainId?: number;
	owner?: string;
	position?: string;
};

export type ApiAmplifierActivity = {
	items: AmplifierActivityQuery[];
	next: string | null;
};
