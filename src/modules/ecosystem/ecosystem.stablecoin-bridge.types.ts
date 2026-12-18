import { ChainId } from '@frankencoin/zchf';
import { Address, Hash } from 'viem';

export const STABLECOIN_BRIDGE_EVENT_KINDS = ['Mint', 'Burn', 'Credit', 'Payout'] as const;
export type StablecoinBridgeEventKind = (typeof STABLECOIN_BRIDGE_EVENT_KINDS)[number];

// All amounts are in ZCHF units (18 decimals), whatever the decimals of the source stablecoin.

// --------------------------------------------------------------------------
// Service

/** Read on chain, the indexer does not hold it */
export type StablecoinBridgeChainState = {
	// source stablecoin
	name: string;
	symbol: string;
	decimals: number;
	balance: string; // held by the bridge, in token decimals
	// bridge
	limit: string;
};

export type StablecoinBridge = StablecoinBridgeChainState & {
	chainId: ChainId;
	bridge: Address;
	token: Address;
	version: number;
	updated: number;
	minted: string;
	mintVolume: string;
	burnVolume: string;
	creditVolume: string;
	payoutVolume: string;
	mintCounter: number;
	burnCounter: number;
	creditCounter: number;
	payoutCounter: number;
};

export type StablecoinBridgeEvent = {
	chainId: number;
	txHash: Hash;
	logIndex: number;
	bridge: Address;
	kind: StablecoinBridgeEventKind;
	account: Address;
	txFrom: Address;
	amount: string;
	minted: string;
	created: number;
	blockheight: number;
};

export type StablecoinBridgeEventFilter = {
	chainId?: number;
	bridge?: Address;
	kind?: StablecoinBridgeEventKind;
	account?: Address;
	from?: number;
	to?: number;
	limit: number;
	after?: string;
};

// --------------------------------------------------------------------------
// Api
export type ApiStablecoinBridgeListing = {
	num: number;
	list: StablecoinBridge[];
};

export type ApiStablecoinBridgeEvents = {
	items: StablecoinBridgeEvent[];
	next: string | null;
};
