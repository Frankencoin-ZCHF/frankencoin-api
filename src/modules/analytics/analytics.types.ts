import { Address } from 'viem';

// --------------------------------------------------------------------------
// Service
export type AnalyticsExposureItem = {
	collateral: {
		address: Address;
		chainId: number;
		name: string;
		symbol: string;
	};
	positions: {
		open: number;
		originals: number;
		clones: number;
	};
	mint: {
		totalMinted: number;
		totalContribution: number;
		totalLimit: number;
		totalMintedRatio: number;
		interestAverage: number;
		totalTheta: number;
		thetaPerFpsToken: number;
	};
	reserveRiskWiped: {
		fpsPrice: number;
		riskRatio: number;
	};
};

export type AnalyticsProfitLossLog = {
	chainId: number;
	minter: Address;
	created: number;
	count: number; // per chain
	kind: string;
	amount: string;
	profits: string; // accumulated, per chain
	losses: string; // accumulated, per chain
	perFPS: string;
};

export type AnalyticsDailyLog = {
	date: string;
	timestamp: number;

	totalInflow: string;
	totalOutflow: string;
	totalEquity: string;
	totalSavings: string;

	fpsTotalSupply: string;
	fpsPrice: string;

	realizedNetEarnings: string;
	earningsPerFPS: string;
};

export type AnalyticsEquityTrade = {
	chainId: number;
	kind: 'Invested' | 'Redeemed';
	trader: Address;
	amount: string; // ZCHF
	shares: string; // FPS
	price: string; // FPS price after the trade
	created: number;
	txHash: string;
};

// --------------------------------------------------------------------------
// Api
export type ApiAnalyticsProfitLossLog = {
	items: AnalyticsProfitLossLog[];
	next: string | null;
};

export type ApiAnalyticsCollateralExposure = {
	general: {
		balanceInReserve: number;
		mintersContribution: number;
		equityInReserve: number;
		fpsPrice: number;
		fpsTotalSupply: number;
		thetaFromPositions: number;
		thetaPerToken: number;
		earningsPerAnnum: number;
		earningsPerToken: number;
		priceToEarnings: number;
		priceToBookValue: number;
	};
	exposures: AnalyticsExposureItem[];
};

export type ApiAnalyticsFpsEarnings = {
	investFees: number;
	redeemFees: number;
	fcsRedemptionFees: number;
	minterProposalFees: number;
	positionProposalFees: number;
	// excess profit share + released reserve, from successful challenges and forced sales
	challengeProfits: number;
	forcedSaleProfits: number;
	otherProfitClaims: number;
	otherContributions: number;

	// loss or costs
	savingsInterestCosts: number;
	// shortfalls covered by equity on successful challenges and forced sales
	challengeLosses: number;
	forcedSaleLosses: number;
	otherLossClaims: number;
};

export type ApiMintingRevenue = {
	// totals in ZCHF per kind: net = excessProfit + reserveReleased - lossCovered
	totals: Record<
		'Challenge' | 'ForcedSale',
		{ excessProfit: number; reserveReleased: number; lossCovered: number; net: number; count: number }
	>;
	days: {
		chainId: number;
		date: string;
		hub: string;
		kind: string;
		timestamp: number;
		excessProfit: number;
		reserveReleased: number;
		lossCovered: number;
		net: number;
		count: number;
	}[];
};
