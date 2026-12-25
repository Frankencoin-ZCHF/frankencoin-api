import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AmplifiedPositionABI, UniswapV3PoolABI } from '@frankencoin/zchf';
import { Address, erc20Abi } from 'viem';
import { VIEM_CONFIG } from 'app.config';
import { IndexerStore } from 'core/indexer/indexer.store';
import { AmplifierPositionRow, AmplifierStatusRow } from 'core/indexer/indexer.types';
import { compareNewestFirst, LogKey, pageNewestFirst } from 'modules/transfer/transfer.cursor';
import { formatFloat, normalizeAddress } from 'utils/format';
import { TtlCache } from 'utils/ttl-cache';
import { positionAmounts, sqrtPriceFromUsd, sqrtPriceFromX96, usdPerZchf } from './amplifier.math';
import { AmplifierFilter, AmplifierPositionQuery, AmplifierQuery, ApiAmplifierActivity } from './amplifier.types';

// Expired test amplifier on mainnet. It is not indexed, but never surface it even if an indexer carries it.
const EXCLUDED_AMPLIFIERS = new Set<string>([normalizeAddress('0x560E4889e01f41612133Af0a363dD686534c2dA7')]);

const LIVE_TTL_MS = 60 * 1000;

type UsdTokenInfo = { symbol: string; decimals: number };
type PoolPrice = { sqrtPrice: number; asOf: number };
type ValuedPosition = AmplifierPositionQuery & { amplifier: string };

/** Registry and debt come from the indexer, the value of the Uniswap positions is read on request. */
@Injectable()
export class AmplifierService {
	private readonly logger = new Logger(this.constructor.name);
	private readonly priceCache = new TtlCache<PoolPrice>(LIVE_TTL_MS, { staleOnError: true });
	private readonly liquidityCache = new TtlCache<bigint>(LIVE_TTL_MS, { staleOnError: true });
	private readonly tokenCache = new TtlCache<UsdTokenInfo>(24 * 60 * 60 * 1000, { staleOnError: true });

	constructor(private readonly store: IndexerStore) {}

	async getAmplifiers(): Promise<AmplifierQuery[]> {
		const statuses = this.statuses();
		const positions = await this.valuePositions(statuses);

		return Promise.all(
			statuses.map(async (s) => {
				const [{ sqrtPrice, asOf }, usd] = await Promise.all([this.poolPrice(s), this.usdToken(s)]);
				const price = usdPerZchf(sqrtPrice, s.zchfIsToken0, usd.decimals);
				const own = positions.filter((p) => p.amplifier === s.address);
				const zchfAmount = own.reduce((sum, p) => sum + p.zchfAmount, 0);
				const usdAmount = own.reduce((sum, p) => sum + p.usdAmount, 0);
				const poolValueZchf = zchfAmount + usdAmount / price;
				const totalBorrowed = formatFloat(BigInt(s.totalBorrowed), 18);

				return {
					chainId: s.chainId,
					address: s.address,
					pool: s.pool,
					zchf: s.zchf,
					usd: s.usd,
					usdSymbol: usd.symbol,
					usdDecimals: usd.decimals,
					zchfIsToken0: s.zchfIsToken0,
					expiration: Number(s.expiration),
					limit: s.limit,
					totalBorrowed: s.totalBorrowed,
					positionCount: s.positionCount,
					zchfAmount,
					usdAmount,
					usdPerZchf: price,
					poolValueZchf,
					avgCollRatio: totalBorrowed > 0 ? poolValueZchf / totalBorrowed : 0,
					asOf,
				};
			})
		);
	}

	/** newest first */
	async getPositions({ amplifier, chainId, owner }: AmplifierFilter = {}): Promise<AmplifierPositionQuery[]> {
		const statuses = this.statuses().filter(
			(s) => (amplifier === undefined || s.address === amplifier) && (chainId === undefined || s.chainId === chainId)
		);
		const positions = await this.valuePositions(statuses);
		return positions.filter((p) => owner === undefined || p.owner === owner);
	}

	/** Mint and Burn log, newest first */
	getActivity({ amplifier, chainId, position }: AmplifierFilter, limit: number, after?: LogKey): ApiAmplifierActivity {
		const activity = this.store.derive('amplifier.activity', ['amplifierActivitys'], () =>
			this.store
				.rows('amplifierActivitys')
				.filter((a) => !EXCLUDED_AMPLIFIERS.has(a.amplifier))
				.map((a) => ({
					...a,
					kind: a.kind as 'Mint' | 'Burn',
					count: Number(a.count),
					created: Number(a.created),
					blockheight: Number(a.blockheight),
				}))
				.sort(compareNewestFirst)
		);

		return pageNewestFirst(activity, {
			limit,
			after,
			filter: (a) =>
				(amplifier === undefined || a.amplifier === amplifier) &&
				(chainId === undefined || a.chainId === chainId) &&
				(position === undefined || a.position === position),
		});
	}

	/**
	 * Value in ZCHF of all positions at the end of each day, from the indexed liquidity and the price of ZCHF in USD.
	 * undefined for a day without a price. `days`: start of day in milliseconds, ascending.
	 */
	async getHistoricalBacking(days: readonly number[], usdPrices: Record<number, number>): Promise<Map<number, number | undefined>> {
		const statuses = this.statuses();
		const decimals = new Map(await Promise.all(statuses.map(async (s) => [s.address, (await this.usdToken(s)).decimals] as const)));
		const positions = new Map(this.store.rows('amplifierPositions').map((p) => [`${p.chainId}:${p.position}`, p]));
		const activity = [...this.store.rows('amplifierActivitys')].sort(
			(a, b) => Number(a.created) - Number(b.created) || Number(a.count) - Number(b.count)
		);

		const liquidity = new Map<string, bigint>();
		const result = new Map<number, number | undefined>();
		let next = 0;

		for (const day of days) {
			for (; next < activity.length && Number(activity[next].created) * 1000 < day + 86_400_000; next++) {
				const { chainId, position, kind, liquidity: change } = activity[next];
				const key = `${chainId}:${position}`;
				liquidity.set(key, (liquidity.get(key) ?? 0n) + (kind === 'Mint' ? BigInt(change) : -BigInt(change)));
			}

			let value: number | undefined = 0;
			for (const [key, amount] of liquidity) {
				const p = positions.get(key);
				const s = p && statuses.find((s) => s.chainId === p.chainId && s.address === p.amplifier);
				if (!s || amount <= 0n) continue;

				const usd = usdPrices[day];
				if (!usd) {
					value = undefined;
					break;
				}
				const usdDecimals = decimals.get(s.address);
				const sqrtPrice = sqrtPriceFromUsd(usd, s.zchfIsToken0, usdDecimals);
				const { amount0, amount1 } = positionAmounts(amount, p.tickLow, p.tickHigh, sqrtPrice);
				const [zchfBase, usdBase] = s.zchfIsToken0 ? [amount0, amount1] : [amount1, amount0];
				value += zchfBase / 10 ** 18 + usdBase / 10 ** usdDecimals / usd;
			}
			result.set(day, value);
		}
		return result;
	}

	private statuses(): AmplifierStatusRow[] {
		return this.store
			.rows('amplifierStatuss')
			.filter((s) => !EXCLUDED_AMPLIFIERS.has(s.address))
			.sort((a, b) => a.chainId - b.chainId || a.address.localeCompare(b.address));
	}

	private async valuePositions(statuses: AmplifierStatusRow[]): Promise<ValuedPosition[]> {
		const rows = this.store.rows('amplifierPositions');

		const valued = await Promise.all(
			statuses.map(async (s) => {
				const [{ sqrtPrice }, usd] = await Promise.all([this.poolPrice(s), this.usdToken(s)]);

				return Promise.all(
					rows
						.filter((p) => p.chainId === s.chainId && p.amplifier === s.address)
						.map(async (p) => {
							const liquidity = await this.liquidity(p);
							const { amount0, amount1 } = positionAmounts(liquidity, p.tickLow, p.tickHigh, sqrtPrice);
							const zchfBase = s.zchfIsToken0 ? amount0 : amount1;
							const usdBase = s.zchfIsToken0 ? amount1 : amount0;

							return {
								chainId: p.chainId,
								position: p.position,
								amplifier: p.amplifier,
								owner: p.owner,
								tickLow: p.tickLow,
								tickHigh: p.tickHigh,
								liquidity: liquidity.toString(),
								borrowed: p.borrowed,
								created: Number(p.created),
								zchfAmount: zchfBase / 10 ** 18,
								usdAmount: usdBase / 10 ** usd.decimals,
							};
						})
				);
			})
		);

		return valued.flat().sort((a, b) => b.created - a.created);
	}

	// Individual readContract calls are batched into one multicall by the transport config (see app.config.ts).
	private async poolPrice({ chainId, pool }: AmplifierStatusRow): Promise<PoolPrice> {
		try {
			return await this.priceCache.getOrCompute(`${chainId}:${pool}`, async () => {
				const slot0 = await VIEM_CONFIG[chainId].readContract({
					address: pool as Address,
					abi: UniswapV3PoolABI,
					functionName: 'slot0',
				});
				return { sqrtPrice: sqrtPriceFromX96(slot0[0]), asOf: Math.floor(Date.now() / 1000) };
			});
		} catch (error) {
			// without the pool price nothing can be valued
			this.logger.warn(`slot0() read failed for pool ${pool} on chain ${chainId}: ${error?.message ?? error}`);
			throw new ServiceUnavailableException('Uniswap pool price is not available');
		}
	}

	private async liquidity(position: AmplifierPositionRow): Promise<bigint> {
		try {
			return await this.liquidityCache.getOrCompute(`${position.chainId}:${position.position}`, () =>
				VIEM_CONFIG[position.chainId].readContract({
					address: position.position as Address,
					abi: AmplifiedPositionABI,
					functionName: 'totalLiquidity',
				})
			);
		} catch {
			// fall back to the indexed running sum (may undercount donated liquidity)
			this.logger.warn(`totalLiquidity() read failed for position ${position.position}, using the indexed value`);
			return BigInt(position.liquidity);
		}
	}

	private async usdToken({ chainId, usd }: AmplifierStatusRow): Promise<UsdTokenInfo> {
		const indexed = this.store.isLoaded('tokens')
			? this.store.rows('tokens').find((t) => t.chainId === chainId && t.address === usd)
			: undefined;
		if (indexed) return indexed;

		return this.tokenCache.getOrCompute(`${chainId}:${usd}`, async () => {
			const client = VIEM_CONFIG[chainId];
			const address = usd as Address;
			const [symbol, decimals] = await Promise.all([
				client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
				client.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
			]);
			return { symbol, decimals };
		});
	}
}
