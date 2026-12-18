import { ChainId } from '@frankencoin/zchf';
import { Address } from 'viem';
import { PriceQueryCurrencies } from '../prices/prices.types';

// --------------------------------------------------------------------------
// Api
export type EcosystemFrankencoin = {
	chainId: ChainId;
	updated: number;
	address: Address;
	supply: number;
	counter: {
		balance: number;
		mint: number;
		burn: number;
	};
};

export type ApiEcosystemFrankencoinInfo = {
	erc20: {
		name: string;
		symbol: string;
		decimals: number;
	};
	chains: EcosystemFrankencoin[];
	token: {
		usd: number;
		supply: number;
	};
	fps: {
		price: number;
		totalSupply: number;
		marketCap: number;
	};
	tvl: PriceQueryCurrencies;
};

export type ApiFrankencoinKeyValue = {
	id: string;
	amount: string;
};

export type ApiFrankencoinSupply = {
	created: number;
	supply: number;
	// supply per chainId
	allocation: Record<number, number>;
};
