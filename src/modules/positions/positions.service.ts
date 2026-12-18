import { ADDRESS } from '@frankencoin/zchf';
import { Injectable } from '@nestjs/common';
import { Address } from 'viem';
import { IndexerStore } from 'core/indexer/indexer.store';
import { normalizeAddress } from 'utils/format';
import {
	ApiOwnerDebt,
	ApiOwnerHistory,
	MintingUpdateFilter,
	MintingUpdateQuery,
	OwnerTransferFilter,
	OwnerTransferQuery,
	Paginated,
	PositionFilter,
	PositionQuery,
} from './positions.types';
import { paginate } from './positions.utils';
import {
	currentRates,
	debtOf,
	hasStatus,
	indexTokens,
	isOpen,
	lastUpdateOfYear,
	ownerHistory,
	tokenKey,
	toMintingUpdate,
	toPosition,
} from './positions.views';

const savingsModule = (chainId: number): string | undefined => (ADDRESS as any)[chainId]?.savingsV2;

@Injectable()
export class PositionsService {
	constructor(private readonly store: IndexerStore) {}

	isLoaded(): boolean {
		return this.store.isLoaded('positions', 'tokens', 'leadrateRateChangeds');
	}

	/** All positions of both versions, newest first */
	private all(): PositionQuery[] {
		return this.store.derive('positions.all', ['positions', 'tokens', 'leadrateRateChangeds'], () => {
			const tokens = indexTokens(this.store.rows('tokens'));
			const rates = currentRates(this.store.rows('leadrateRateChangeds'), savingsModule);

			// a position whose token is not loaded yet appears with the next load
			return this.store
				.rows('positions')
				.filter((p) => tokens.has(tokenKey(p.chainId, p.collateral)))
				.map((p) => toPosition(p, tokens.get(tokenKey(p.chainId, p.collateral)), rates.get(p.chainId) ?? 0))
				.sort((a, b) => b.created - a.created);
		});
	}

	getPositions(filter: PositionFilter = {}): PositionQuery[] {
		const { chainId, version, owner, collateral, status } = filter;
		const now = Date.now();

		return this.all().filter(
			(p) =>
				(chainId === undefined || p.chainId === chainId) &&
				(version === undefined || p.version === version) &&
				(!owner || p.owner === normalizeAddress(owner)) &&
				(!collateral || p.collateral === normalizeAddress(collateral)) &&
				(!status || hasStatus(p, status, now))
		);
	}

	/** Not closed, not denied, with collateral */
	getOpenPositions(): PositionQuery[] {
		return this.all().filter(isOpen);
	}

	getPosition(position: Address, chainId?: number): PositionQuery | undefined {
		const address = normalizeAddress(position);
		return this.all().find((p) => p.position === address && (chainId === undefined || p.chainId === chainId));
	}

	// --------------------------------------------------------------------------
	/** Newest first */
	private mintingUpdates(): MintingUpdateQuery[] {
		return this.store.derive('positions.mintingUpdates', ['mintingUpdates', 'tokens'], () => {
			const tokens = indexTokens(this.store.rows('tokens'));
			return this.store
				.rows('mintingUpdates')
				.filter((m) => tokens.has(tokenKey(m.chainId, m.collateral)))
				.map((m) => toMintingUpdate(m, tokens.get(tokenKey(m.chainId, m.collateral))))
				.sort((a, b) => b.created - a.created || b.count - a.count);
		});
	}

	/** Updates per `chainId:position`, newest first */
	private mintingUpdatesByPosition(): Map<string, MintingUpdateQuery[]> {
		const updates = this.mintingUpdates();
		return this.store.derive('positions.mintingUpdatesByPosition', ['mintingUpdates', 'tokens'], () => {
			const map = new Map<string, MintingUpdateQuery[]>();
			for (const m of updates) {
				const key = `${m.chainId}:${m.position}`;
				if (!map.has(key)) map.set(key, []);
				map.get(key).push(m);
			}
			return map;
		});
	}

	getPositionMintingUpdates(chainId: number, position: Address): MintingUpdateQuery[] {
		return this.mintingUpdatesByPosition().get(`${chainId}:${normalizeAddress(position)}`) ?? [];
	}

	getMintingUpdates(filter: MintingUpdateFilter = {}, limit?: number, after?: string): Paginated<MintingUpdateQuery> {
		const { chainId, position, owner, feePaid } = filter;
		const items = this.mintingUpdates().filter(
			(m) =>
				(chainId === undefined || m.chainId === chainId) &&
				(!position || m.position === normalizeAddress(position)) &&
				(!owner || m.owner === normalizeAddress(owner)) &&
				(!feePaid || BigInt(m.feePaid) > 0n)
		);
		return paginate(items, (m) => `${m.chainId}:${m.position}:${m.count}`, limit, after);
	}

	// --------------------------------------------------------------------------
	/** Oldest first */
	private transfers(filter: OwnerTransferFilter): OwnerTransferQuery[] {
		const rows = this.store.derive('positions.ownerTransfers', ['positionOwnerTransfers'], () =>
			this.store
				.rows('positionOwnerTransfers')
				.map(
					(t): OwnerTransferQuery => ({
						chainId: t.chainId,
						position: normalizeAddress(t.position),
						count: Number(t.count),
						version: t.version as 1 | 2,
						txHash: t.txHash as `0x${string}`,
						created: Number(t.created),
						previousOwner: normalizeAddress(t.previousOwner),
						newOwner: normalizeAddress(t.newOwner),
					})
				)
				.sort((a, b) => a.created - b.created || a.count - b.count)
		);

		const { chainId, position, owner } = filter;
		const holder = owner && normalizeAddress(owner);
		return rows.filter(
			(t) =>
				(chainId === undefined || t.chainId === chainId) &&
				(!position || t.position === normalizeAddress(position)) &&
				(!holder || t.previousOwner === holder || t.newOwner === holder)
		);
	}

	/** Newest first */
	getOwnerTransfers(filter: OwnerTransferFilter = {}, limit?: number, after?: string): Paginated<OwnerTransferQuery> {
		const items = this.transfers(filter).reverse();
		return paginate(items, (t) => `${t.chainId}:${t.position}:${t.count}`, limit, after);
	}

	getOwnerHistory(owner: Address): ApiOwnerHistory {
		const address = normalizeAddress(owner);
		const expirations = new Map(this.all().map((p) => [`${p.chainId}:${p.position}`, p.expiration]));
		return ownerHistory(
			address,
			this.transfers({ owner: address }),
			(ref) => expirations.get(`${ref.chainId}:${ref.position}`),
			Date.now()
		);
	}

	getOwnerDebt(owner: Address): ApiOwnerDebt {
		return this.getOwnerHistory(owner).map(({ year, positions }) => {
			const debt = positions.reduce(
				(sum, ref) => sum + debtOf(lastUpdateOfYear(this.getPositionMintingUpdates(ref.chainId, ref.position), year)),
				0n
			);
			return { year, debt: debt.toString() };
		});
	}
}
