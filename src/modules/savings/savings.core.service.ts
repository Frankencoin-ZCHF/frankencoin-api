import { Injectable } from '@nestjs/common';
import { ADDRESS } from '@frankencoin/zchf';
import { IndexerClient } from 'core/indexer/indexer.client';
import { IndexerStore } from 'core/indexer/indexer.store';
import { formatFloat, normalizeAddress } from 'utils/format';
import { TtlCache } from 'utils/ttl-cache';
import {
	ApiSavingsAccounts,
	ApiSavingsActivity,
	ApiSavingsInfo,
	SavingsBalance,
	SavingsFilter,
	SavingsModuleStatus,
} from './savings.core.types';

@Injectable()
export class SavingsCoreService {
	private readonly activityCache = new TtlCache<ApiSavingsActivity>(60 * 1000);

	constructor(
		private readonly store: IndexerStore,
		private readonly indexer: IndexerClient
	) {}

	getInfo(): ApiSavingsInfo {
		return this.store.derive('savings.info', ['savingsStatuss', 'eRC20Statuss'], () => {
			const modules: SavingsModuleStatus[] = this.store
				.rows('savingsStatuss')
				.map((r) => ({
					chainId: r.chainId,
					module: r.module,
					updated: Number(r.updated),
					balance: r.balance,
					save: r.save,
					withdraw: r.withdraw,
					interest: r.interest,
					rate: r.rate,
					counter: {
						save: Number(r.counterSave),
						withdraw: Number(r.counterWithdraw),
						interest: Number(r.counterInterest),
						rateProposed: Number(r.counterRateProposed),
						rateChanged: Number(r.counterRateChanged),
					},
				}))
				.sort((a, b) => a.chainId - b.chainId || a.module.localeCompare(b.module));

			const totalBalance = modules.reduce((sum, m) => sum + BigInt(m.balance), 0n);
			const totalInterest = modules.reduce((sum, m) => sum + BigInt(m.interest), 0n);

			const zchf = new Set(
				Object.entries(ADDRESS as Record<string, { frankencoin?: string; ccipBridgedFrankencoin?: string }>).map(
					([chainId, a]) => `${chainId}:${normalizeAddress(a.frankencoin ?? a.ccipBridgedFrankencoin)}`
				)
			);
			const supply = this.store
				.rows('eRC20Statuss')
				.filter((t) => zchf.has(`${t.chainId}:${t.token}`))
				.reduce((sum, t) => sum + BigInt(t.supply), 0n);

			return {
				modules,
				totalBalance: totalBalance.toString(),
				totalInterest: totalInterest.toString(),
				ratioOfSupply: supply > 0n ? formatFloat(totalBalance) / formatFloat(supply) : 0,
			};
		});
	}

	/** accounts with a balance, biggest first */
	getAccounts({ account, chainId, module }: SavingsFilter, limit: number, offset: number): ApiSavingsAccounts {
		const rows = this.getRanked().filter(
			(r) =>
				(account === undefined || r.account === account) &&
				(chainId === undefined || r.chainId === chainId) &&
				(module === undefined || r.module === module)
		);

		return {
			items: rows.slice(offset, offset + limit),
			next: offset + limit < rows.length ? String(offset + limit) : null,
		};
	}

	getRanked(): SavingsBalance[] {
		return this.store.derive('savings.ranked', ['savingsMappings'], () =>
			this.store
				.rows('savingsMappings')
				.filter((r) => BigInt(r.balance) > 0n)
				.map((r) => ({ row: r, balance: BigInt(r.balance) }))
				.sort((a, b) => (a.balance < b.balance ? 1 : a.balance > b.balance ? -1 : 0))
				.map(({ row }) => ({
					chainId: row.chainId,
					module: row.module,
					account: row.account,
					created: Number(row.created),
					updated: Number(row.updated),
					balance: row.balance,
					save: row.save,
					withdraw: row.withdraw,
					interest: row.interest,
					counter: {
						save: Number(row.counterSave),
						withdraw: Number(row.counterWithdraw),
						interest: Number(row.counterInterest),
					},
				}))
		);
	}

	/** newest first */
	getActivity({ account, chainId, module }: SavingsFilter, limit: number, after?: string): Promise<ApiSavingsActivity> {
		const key = JSON.stringify([account, chainId, module, limit, after]);

		return this.activityCache.getOrCompute(key, async () => {
			const page = await this.indexer.page('savingsActivitys', {
				where: { account, chainId, module },
				orderBy: 'created',
				orderDirection: 'desc',
				limit,
				after,
			});

			return {
				items: page.items.map((r) => ({
					...r,
					created: Number(r.created),
					blockheight: Number(r.blockheight),
					count: Number(r.count),
				})),
				next: page.hasNextPage ? page.endCursor : null,
			};
		});
	}
}
