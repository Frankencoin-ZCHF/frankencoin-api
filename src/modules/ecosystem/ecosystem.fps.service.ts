import { ADDRESS, ChainIdMain, EquityABI, FrankencoinABI } from '@frankencoin/zchf';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { VIEM_CONFIG } from 'app.config';
import { IndexerStore } from 'core/indexer/indexer.store';
import { formatFloat } from 'utils/format';
import { mainnet } from 'viem/chains';
import { sumEcosystem } from './ecosystem.frankencoin.math';
import { ApiEcosystemFpsInfo } from './ecosystem.fps.types';

const REFRESH_MS = 60_000;

type ChainState = { price: bigint; totalSupply: bigint; minterReserve: bigint; balanceReserve: bigint };

@Injectable()
export class EcosystemFpsService implements OnModuleInit {
	private readonly logger = new Logger(this.constructor.name);
	private chainState: ChainState | undefined;

	constructor(private readonly store: IndexerStore) {}

	onModuleInit() {
		void this.refresh();
	}

	/** undefined until the chain state is read and the indexer totals are loaded */
	getEcosystemFpsInfo(): ApiEcosystemFpsInfo | undefined {
		const state = this.chainState;
		if (!state || !this.store.isLoaded('commonEcosystems')) return undefined;

		const totals = this.store.derive('ecosystem.totals', ['commonEcosystems'], () => sumEcosystem(this.store.rows('commonEcosystems')));
		const { price, totalSupply, minterReserve, balanceReserve } = state;

		return {
			erc20: {
				name: 'Frankencoin Pool Share',
				symbol: 'FPS',
				decimals: 18,
			},
			chains: {
				[mainnet.id as ChainIdMain]: {
					chainId: mainnet.id,
					address: ADDRESS[mainnet.id].equity,
				},
			},
			token: {
				price: formatFloat(price),
				totalSupply: formatFloat(totalSupply),
				marketCap: formatFloat(price * totalSupply, 18 * 2),
			},
			earnings: {
				profit: formatFloat(totals.get('Equity:Profits') ?? 0n),
				loss: formatFloat(totals.get('Equity:Losses') ?? 0n),
			},
			reserve: {
				balance: formatFloat(balanceReserve),
				equity: formatFloat(balanceReserve - minterReserve),
				minter: formatFloat(minterReserve),
			},
		};
	}

	/** Price and reserve change with every block that touches the reserve, the indexer does not hold them. */
	@Interval(REFRESH_MS)
	async refresh() {
		const client = VIEM_CONFIG[mainnet.id];
		const { equity, frankencoin } = ADDRESS[mainnet.id];

		try {
			const [price, totalSupply, minterReserve, balanceReserve] = await Promise.all([
				client.readContract({ address: equity, abi: EquityABI, functionName: 'price' }),
				client.readContract({ address: equity, abi: EquityABI, functionName: 'totalSupply' }),
				client.readContract({ address: frankencoin, abi: FrankencoinABI, functionName: 'minterReserve' }),
				client.readContract({ address: frankencoin, abi: FrankencoinABI, functionName: 'balanceOf', args: [equity] }),
			]);
			this.chainState = { price, totalSupply, minterReserve, balanceReserve };
		} catch (error) {
			this.logger.warn(`Failed to read FPS state: ${error?.message ?? error}`);
		}
	}
}
