import { Address, Hash } from 'viem';

// --------------------------------------------------------------------------
// Query
export const POSITION_STATUS = ['open', 'requested', 'denied'] as const;
export type PositionStatus = (typeof POSITION_STATUS)[number];

export type PositionFilter = {
	chainId?: number;
	version?: number;
	owner?: Address;
	collateral?: Address;
	status?: PositionStatus;
};

// --------------------------------------------------------------------------
// Api
export type PositionQuery = {
	chainId: number;
	position: Address;
	version: 1 | 2;
	owner: Address;
	original: Address;
	parent: Address; // V1: same as original

	collateral: Address;
	collateralName: string;
	collateralSymbol: string;
	collateralDecimals: number;

	created: number;
	isOriginal: boolean;
	isClone: boolean;
	minimumCollateral: string;
	annualInterestPPM: number; // V2: lead rate + risk premium
	riskPremiumPPM: number | null; // V2 only
	reserveContribution: number;
	start: number;
	expiration: number;
	challengePeriod: number;

	price: string;
	collateralBalance: string;
	minted: string;
	limitForPosition: string;
	availableForPosition: string;
	limitForClones: string;
	availableForClones: string;
	availableForMinting: string | null; // V2 only
	cooldown: number;
	closed: boolean;
	denied: boolean;
	denyDate: number;
	updated: number;
};

export type MintingUpdateQuery = {
	chainId: number;
	position: Address;
	count: number;
	version: 1 | 2;
	txHash: Hash;
	created: number;
	owner: Address;
	isClone: boolean;
	collateral: Address;
	collateralName: string;
	collateralSymbol: string;
	collateralDecimals: number;
	size: string;
	price: string;
	minted: string;
	sizeAdjusted: string;
	priceAdjusted: string;
	mintedAdjusted: string;
	annualInterestPPM: number;
	basePremiumPPM: number | null; // V2 only
	riskPremiumPPM: number | null; // V2 only
	reserveContribution: number;
	feeTimeframe: number;
	feePPM: number;
	feePaid: string;
};

export type MintingUpdateFilter = {
	chainId?: number;
	position?: Address;
	owner?: Address;
	feePaid?: boolean; // only updates that charged a fee
};

export type OwnerTransferQuery = {
	chainId: number;
	position: Address;
	count: number;
	version: 1 | 2;
	txHash: Hash;
	created: number;
	previousOwner: Address;
	newOwner: Address;
};

export type OwnerTransferFilter = {
	chainId?: number;
	position?: Address;
	owner?: Address; // previous or new owner
};

export type Paginated<T> = { items: T[]; next: string | null };

export type PositionRef = { chainId: number; position: Address };

export type ApiOwnerDebt = { year: number; debt: string }[];
export type ApiOwnerHistory = { year: number; positions: PositionRef[] }[];
