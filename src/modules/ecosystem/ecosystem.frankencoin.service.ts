import { ADDRESS, ChainId, SupportedChainIds } from '@frankencoin/zchf';
import { Injectable } from '@nestjs/common';
import { IndexerStore } from 'core/indexer/indexer.store';
import { PricesService } from 'modules/prices/prices.service';
import { formatFloat, normalizeAddress } from 'utils/format';
import { mainnet } from 'viem/chains';
import { EcosystemCollateralService } from './ecosystem.collateral.service';
import { EcosystemFpsService } from './ecosystem.fps.service';
import { buildSupplyHistory, sumEcosystem } from './ecosystem.frankencoin.math';
import {
	ApiEcosystemFrankencoinInfo,
	ApiFrankencoinKeyValue,
	ApiFrankencoinSupply,
	EcosystemFrankencoin,
} from './ecosystem.frankencoin.types';

function zchfAddress(chainId: number): string | undefined {
	const addresses = ADDRESS[chainId as ChainId] as { frankencoin?: string; ccipBridgedFrankencoin?: string } | undefined;
	const address = chainId === mainnet.id ? addresses?.frankencoin : addresses?.ccipBridgedFrankencoin;
	return address ? normalizeAddress(address) : undefined;
}

@Injectable()
export class EcosystemFrankencoinService {
	constructor(
		private readonly store: IndexerStore,
		private readonly fpsService: EcosystemFpsService,
		private readonly collService: EcosystemCollateralService,
		private readonly pricesService: PricesService
	) {}

	isLoaded(): boolean {
		return this.store.isLoaded('eRC20Statuss');
	}

	/** Does not throw while loading: `chains` is empty and the supply 0 until `isLoaded()`. */
	getEcosystemFrankencoinInfo(): ApiEcosystemFrankencoinInfo {
		const chains = this.getChains();

		return {
			erc20: {
				name: 'Frankencoin',
				symbol: 'ZCHF',
				decimals: 18,
			},
			chains,
			token: {
				usd: Object.values(this.pricesService.getPrices()).find((p) => p.symbol === 'ZCHF')?.price?.usd || 1,
				supply: chains.reduce((sum, chain) => sum + chain.supply, 0),
			},
			fps: this.fpsService.getEcosystemFpsInfo()?.token,
			tvl: this.collService.getCollateralStats()?.totalValueLocked ?? {},
		};
	}

	/** Protocol totals, or those of one chain */
	getKeyValues(chainId?: number): ApiFrankencoinKeyValue[] {
		return [...sumEcosystem(this.store.rows('commonEcosystems'), chainId)]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([id, amount]) => ({ id, amount: amount.toString() }));
	}

	/** Daily ZCHF supply over all chains, ascending */
	getTotalSupply(): ApiFrankencoinSupply[] {
		return this.store.derive('ecosystem.supply', ['tokenSupplyDailys'], () =>
			buildSupplyHistory(
				this.store.rows('tokenSupplyDailys').filter((r) => r.token === zchfAddress(r.chainId)),
				SupportedChainIds
			)
		);
	}

	private getChains(): EcosystemFrankencoin[] {
		if (!this.isLoaded()) return [];

		return this.store.derive('ecosystem.chains', ['eRC20Statuss'], () =>
			this.store
				.rows('eRC20Statuss')
				.filter((r) => r.token === zchfAddress(r.chainId))
				.map((r) => ({
					chainId: r.chainId as ChainId,
					updated: Number(r.updated),
					address: r.token as EcosystemFrankencoin['address'],
					supply: formatFloat(BigInt(r.supply)),
					counter: {
						mint: Number(r.mint),
						burn: Number(r.burn),
						balance: Number(r.balance),
					},
				}))
				.sort((a, b) => a.chainId - b.chainId)
		);
	}
}
