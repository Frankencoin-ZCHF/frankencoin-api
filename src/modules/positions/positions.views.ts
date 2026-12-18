import { Address, Hash } from 'viem';
import { LeadrateRateChangedRow, MintingUpdateRow, PositionRow, TokenRow } from 'core/indexer/indexer.types';
import { FIVEDAYS_MS } from 'utils/const-helper';
import { MintingUpdateQuery, OwnerTransferQuery, PositionQuery, PositionRef, PositionStatus } from './positions.types';

// Pure views of the indexer rows.

export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;

export function indexTokens(rows: readonly TokenRow[]): Map<string, TokenRow> {
	return new Map(rows.map((t) => [tokenKey(t.chainId, t.address), t]));
}

/** Current lead rate per chain, of the module `moduleOf` names */
export function currentRates(rows: readonly LeadrateRateChangedRow[], moduleOf: (chainId: number) => string | undefined) {
	const latest = new Map<number, LeadrateRateChangedRow>();
	for (const row of rows) {
		if (row.module.toLowerCase() !== moduleOf(row.chainId)?.toLowerCase()) continue;
		const held = latest.get(row.chainId);
		const newer =
			!held ||
			BigInt(row.blockheight) > BigInt(held.blockheight) ||
			(row.blockheight === held.blockheight && BigInt(row.count) > BigInt(held.count));
		if (newer) latest.set(row.chainId, row);
	}
	return new Map([...latest].map(([chainId, row]) => [chainId, row.approvedRate]));
}

export function toPosition(row: PositionRow, token: TokenRow, baseRatePPM: number): PositionQuery {
	const inactive = row.closed || row.denied;
	const limit = (BigInt(row.collateralBalance) * BigInt(row.price)) / 10n ** 18n;

	return {
		chainId: row.chainId,
		position: row.position.toLowerCase() as Address,
		version: row.version as 1 | 2,
		owner: row.owner.toLowerCase() as Address,
		original: row.original.toLowerCase() as Address,
		parent: row.parent.toLowerCase() as Address,

		collateral: row.collateral.toLowerCase() as Address,
		collateralName: token.name,
		collateralSymbol: token.symbol,
		collateralDecimals: token.decimals,

		created: Number(row.created),
		isOriginal: row.isOriginal,
		isClone: !row.isOriginal,
		minimumCollateral: row.minimumCollateral,
		annualInterestPPM: row.version === 1 ? row.annualInterestPPM ?? 0 : baseRatePPM + (row.riskPremiumPPM ?? 0),
		riskPremiumPPM: row.version === 1 ? null : row.riskPremiumPPM ?? 0,
		reserveContribution: row.reserveContribution,
		start: Number(row.start),
		expiration: Number(row.expiration),
		challengePeriod: Number(row.challengePeriod),

		price: row.price,
		collateralBalance: row.collateralBalance,
		minted: row.minted,
		limitForPosition: limit.toString(),
		// a closed or denied position cannot mint, the indexed availability is stale
		availableForPosition: inactive ? '0' : (limit - BigInt(row.minted)).toString(),
		limitForClones: row.limitForClones,
		availableForClones: inactive ? '0' : row.availableForClones,
		availableForMinting: row.version === 1 ? null : inactive ? '0' : row.availableForMinting ?? '0',
		cooldown: Number(row.cooldown),
		closed: row.closed,
		denied: row.denied,
		denyDate: Number(row.denyDate),
		updated: Number(row.updated),
	};
}

export function isOpen(p: PositionQuery): boolean {
	return !p.closed && !p.denied && BigInt(p.collateralBalance) > 0n;
}

export function hasStatus(p: PositionQuery, status: PositionStatus, now: number): boolean {
	switch (status) {
		case 'open':
			return isOpen(p);
		// started within the last 5 days, or not yet
		case 'requested':
			return p.start * 1000 + FIVEDAYS_MS > now;
		// denied within the last 5 days
		case 'denied':
			return p.denyDate > 0 && p.denyDate * 1000 + FIVEDAYS_MS > now;
	}
}

export function toMintingUpdate(row: MintingUpdateRow, token: TokenRow): MintingUpdateQuery {
	return {
		chainId: row.chainId,
		position: row.position.toLowerCase() as Address,
		count: Number(row.count),
		version: row.version as 1 | 2,
		txHash: row.txHash as Hash,
		created: Number(row.created),
		owner: row.owner.toLowerCase() as Address,
		isClone: row.isClone,
		collateral: row.collateral.toLowerCase() as Address,
		collateralName: token.name,
		collateralSymbol: token.symbol,
		collateralDecimals: token.decimals,
		size: row.size,
		price: row.price,
		minted: row.minted,
		sizeAdjusted: row.sizeAdjusted,
		priceAdjusted: row.priceAdjusted,
		mintedAdjusted: row.mintedAdjusted,
		annualInterestPPM: row.annualInterestPPM,
		basePremiumPPM: row.basePremiumPPM,
		riskPremiumPPM: row.riskPremiumPPM,
		reserveContribution: row.reserveContribution,
		feeTimeframe: row.feeTimeframe,
		feePPM: row.feePPM,
		feePaid: row.feePaid,
	};
}

// --------------------------------------------------------------------------
// Owner reporting, years are UTC

const yearOf = (seconds: number) => new Date(seconds * 1000).getUTCFullYear();
const endOfYear = (year: number) => Date.UTC(year + 1, 0, 1) / 1000;
const refKey = (r: PositionRef) => `${r.chainId}:${r.position}`;

/** Latest update before the end of the year. `updates` of one position, newest first. */
export function lastUpdateOfYear(updates: readonly MintingUpdateQuery[], year: number): MintingUpdateQuery | undefined {
	return updates.find((u) => u.created < endOfYear(year));
}

/**
 * Positions the owner held per year and that had not expired by the end of it (current year: by now).
 * `transfers` are those involving the owner, oldest first.
 */
export function ownerHistory(
	owner: Address,
	transfers: readonly OwnerTransferQuery[],
	expirationOf: (ref: PositionRef) => number | undefined,
	now: number
): { year: number; positions: PositionRef[] }[] {
	const currentYear = yearOf(now / 1000);
	const years = [...new Set([...transfers.map((t) => yearOf(t.created)), currentYear])].sort((a, b) => a - b);

	return years
		.map((year) => {
			const held = new Map<string, PositionRef>();
			for (const t of transfers) {
				if (yearOf(t.created) > year) continue;
				const ref = { chainId: t.chainId, position: t.position };
				if (t.newOwner === owner) held.set(refKey(ref), ref);
				else if (t.previousOwner === owner) held.delete(refKey(ref));
			}

			const cutoff = year === currentYear ? now / 1000 : endOfYear(year);
			const positions = [...held.values()].filter((ref) => !((expirationOf(ref) ?? Infinity) < cutoff));
			return { year, positions };
		})
		.filter((entry) => entry.year !== currentYear || entry.positions.length > 0);
}

/** Debt of one position at the end of a year: minted without the reserve share */
export function debtOf(update: MintingUpdateQuery | undefined): bigint {
	if (!update) return 0n;
	return (BigInt(update.minted) * (1_000_000n - BigInt(update.reserveContribution))) / 1_000_000n;
}
