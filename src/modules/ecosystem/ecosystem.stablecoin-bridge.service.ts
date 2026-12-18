import { ChainId, ERC20ABI, StablecoinBridgeV1ABI } from '@frankencoin/zchf';
import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { VIEM_CONFIG } from 'app.config';
import { IndexerClient } from 'core/indexer/indexer.client';
import { IndexerStore } from 'core/indexer/indexer.store';
import { StablecoinBridgeStatusRow } from 'core/indexer/indexer.types';
import { Address, Hash } from 'viem';
import {
	ApiStablecoinBridgeEvents,
	ApiStablecoinBridgeListing,
	StablecoinBridge,
	StablecoinBridgeChainState,
	StablecoinBridgeEventFilter,
	StablecoinBridgeEventKind,
} from './ecosystem.stablecoin-bridge.types';

const REFRESH_MS = 60_000;

const keyOf = (b: { chainId: number; bridge: string }) => `${b.chainId}:${b.bridge}`;

@Injectable()
export class EcosystemStablecoinBridgeService implements OnModuleInit {
	private readonly logger = new Logger(this.constructor.name);
	private readonly chainStates = new Map<string, StablecoinBridgeChainState>();

	constructor(
		private readonly store: IndexerStore,
		private readonly client: IndexerClient
	) {}

	onModuleInit() {
		// also covers the first load of the table and newly active bridges
		this.store.onChange((changed) => {
			if (changed.has('stablecoinBridgeStatuss')) return this.refresh();
		});
		void this.refresh();
	}

	/** Bridges whose chain state is read, empty before `isLoaded()` */
	getList(): ApiStablecoinBridgeListing {
		const rows = this.store.isLoaded('stablecoinBridgeStatuss') ? this.store.rows('stablecoinBridgeStatuss') : [];

		const list = rows
			.filter((b) => this.chainStates.has(keyOf(b)))
			.map(
				(b): StablecoinBridge => ({
					chainId: b.chainId as ChainId,
					bridge: b.bridge as Address,
					token: b.token as Address,
					version: b.version,
					updated: Number(b.updated),
					minted: b.minted,
					mintVolume: b.mintVolume,
					burnVolume: b.burnVolume,
					creditVolume: b.creditVolume,
					payoutVolume: b.payoutVolume,
					mintCounter: Number(b.mintCounter),
					burnCounter: Number(b.burnCounter),
					creditCounter: Number(b.creditCounter),
					payoutCounter: Number(b.payoutCounter),
					...this.chainStates.get(keyOf(b)),
				})
			);

		return { num: list.length, list };
	}

	/** True once every indexed bridge is listed. An empty list means nothing before that. */
	isLoaded(): boolean {
		if (!this.store.isLoaded('stablecoinBridgeStatuss')) return false;
		return this.store.rows('stablecoinBridgeStatuss').every((b) => this.chainStates.has(keyOf(b)));
	}

	@Interval(REFRESH_MS)
	async refresh() {
		if (!this.store.isLoaded('stablecoinBridgeStatuss')) return;

		await Promise.all(
			this.store.rows('stablecoinBridgeStatuss').map(async (bridge) => {
				try {
					this.chainStates.set(keyOf(bridge), await this.readOnChain(bridge));
				} catch (error) {
					// the previous state of this bridge stays
					this.logger.warn(`Failed to read bridge ${keyOf(bridge)}: ${error?.message ?? error}`);
				}
			})
		);
	}

	private async readOnChain(row: StablecoinBridgeStatusRow): Promise<StablecoinBridgeChainState> {
		const client = VIEM_CONFIG[row.chainId];
		const bridge = row.bridge as Address;
		const token = row.token as Address;

		const [name, symbol, decimals, balance, limit] = await Promise.all([
			client.readContract({ address: token, abi: ERC20ABI, functionName: 'name' }),
			client.readContract({ address: token, abi: ERC20ABI, functionName: 'symbol' }),
			client.readContract({ address: token, abi: ERC20ABI, functionName: 'decimals' }),
			client.readContract({ address: token, abi: ERC20ABI, functionName: 'balanceOf', args: [bridge] }),
			// `limit()` exists in V1 and V2
			client.readContract({ address: bridge, abi: StablecoinBridgeV1ABI, functionName: 'limit' }),
		]);

		return { name, symbol, decimals: Number(decimals), balance: balance.toString(), limit: limit.toString() };
	}

	async getEvents(filter: StablecoinBridgeEventFilter): Promise<ApiStablecoinBridgeEvents> {
		const { limit, after, from, to, ...equals } = filter;

		// Ponder treats a filter on `undefined` as `is null`, so only set what is given
		const where = Object.fromEntries(
			Object.entries({ ...equals, created_gte: from?.toString(), created_lt: to?.toString() }).filter(([, v]) => v !== undefined)
		);

		try {
			const page = await this.client.page('stablecoinBridgeHistorys', {
				where,
				orderBy: 'created',
				orderDirection: 'desc',
				limit,
				after,
			});

			return {
				items: page.items.map((e) => ({
					...e,
					txHash: e.txHash as Hash,
					bridge: e.bridge as Address,
					kind: e.kind as StablecoinBridgeEventKind,
					account: e.account as Address,
					txFrom: e.txFrom as Address,
					created: Number(e.created),
					blockheight: Number(e.blockheight),
				})),
				next: page.hasNextPage ? page.endCursor : null,
			};
		} catch (error) {
			this.logger.warn(`Failed to fetch stablecoin bridge events: ${error?.message ?? error}`);
			throw new ServiceUnavailableException('Stablecoin bridge events unavailable');
		}
	}
}
