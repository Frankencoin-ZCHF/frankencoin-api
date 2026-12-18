import { ERC20Info, PriceQueryCurrencies } from './../prices/prices.types';
import { Address } from 'viem';

// --------------------------------------------------------------------------
// Api
export type EcosystemCollateralItem = ERC20Info & {
	positions: Address[]; // all positions with this collateral
};

export type ApiEcosystemCollateralList = EcosystemCollateralItem[];

export type ApiEcosystemCollateralStatsItem = ERC20Info & {
	// open positions, a stablecoin bridge counts as one original
	positions: {
		open: number;
		requested: number;
		originals: number;
		clones: number;
	};
	price: PriceQueryCurrencies;
	totalMinted: number;
	totalLimit: number;
	totalBalanceRaw: string;
	totalValueLocked: PriceQueryCurrencies;
};

export type ApiEcosystemCollateralStats = {
	totalValueLocked: PriceQueryCurrencies;
	collaterals: ApiEcosystemCollateralStatsItem[];
};
