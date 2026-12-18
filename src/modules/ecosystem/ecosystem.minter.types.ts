import { ChainId } from '@frankencoin/zchf';
import { Address } from 'viem';

// --------------------------------------------------------------------------
// Api
export type MinterQuery = {
	chainId: ChainId;
	txHash: string;
	minter: Address;
	applicationPeriod: number;
	applicationFee: string;
	applyMessage: string;
	applyDate: number;
	suggestor: Address;
	denyMessage: string | null;
	denyDate: number | null;
	denyTxHash: string | null;
	vetor: Address | null;
};
