import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { IndexerClient } from 'core/indexer/indexer.client';
import { IndexerStore } from 'core/indexer/indexer.store';
import { EcosystemFpsService } from 'modules/ecosystem/ecosystem.fps.service';
import { Address, formatUnits } from 'viem';
import { buildDailyLogs, buildExposures, buildMintingRevenue, ExposurePosition } from './analytics.math';
import {
	AnalyticsDailyLog,
	AnalyticsEquityTrade,
	ApiAnalyticsCollateralExposure,
	ApiAnalyticsFpsEarnings,
	ApiAnalyticsProfitLossLog,
	ApiMintingRevenue,
} from './analytics.types';

const POSITION_PROPOSAL_FEE = 1000; // ZCHF

const toNumber = (value: bigint) => Number(formatUnits(value, 18));
const sum = <T>(rows: readonly T[], value: (row: T) => string) => rows.reduce((total, row) => total + BigInt(value(row)), 0n);

@Injectable()
export class AnalyticsService {
	private readonly logger = new Logger(this.constructor.name);

	constructor(
		private readonly store: IndexerStore,
		private readonly client: IndexerClient,
		private readonly fps: EcosystemFpsService
	) {}

	/** Profits and losses of all chains or one, newest first */
	async getProfitLossLog(query: { chainId?: number; limit: number; after?: string }): Promise<ApiAnalyticsProfitLossLog> {
		const { chainId, limit, after } = query;

		try {
			const page = await this.client.page('frankencoinProfitLosss', {
				where: chainId === undefined ? {} : { chainId },
				orderBy: 'created',
				orderDirection: 'desc',
				limit,
				after,
			});

			return {
				items: page.items.map((i) => ({ ...i, minter: i.minter as Address, created: Number(i.created), count: Number(i.count) })),
				next: page.hasNextPage ? page.endCursor : null,
			};
		} catch (error) {
			this.logger.warn(`Failed to fetch profit loss log: ${error?.message ?? error}`);
			throw new ServiceUnavailableException('Profit and loss log unavailable');
		}
	}

	/** One entry per day with activity on any chain, ascending */
	getDailyLog(from = 0, to = Number.MAX_SAFE_INTEGER): AnalyticsDailyLog[] {
		const logs = this.store.derive('analytics.daily', ['ecosystemDailys'], () => buildDailyLogs(this.store.rows('ecosystemDailys')));
		return logs.filter((log) => log.timestamp >= from && log.timestamp <= to);
	}

	/** FPS investments and redemptions since `since` (unix seconds, inclusive), oldest first */
	async getEquityTrades(since: number, kind?: AnalyticsEquityTrade['kind']): Promise<AnalyticsEquityTrade[]> {
		const trades = await this.client.all('equityTrades', {
			where: { created_gte: String(since), ...(kind ? { kind } : {}) },
			orderBy: 'created',
			orderDirection: 'asc',
		});

		return trades.map(({ count, ...trade }) => ({
			...trade,
			kind: trade.kind as AnalyticsEquityTrade['kind'],
			trader: trade.trader as Address,
			created: Number(trade.created),
		}));
	}

	getCollateralExposure(): ApiAnalyticsCollateralExposure {
		const fps = this.getFpsInfo();
		const tokens = this.store.derive(
			'analytics.tokens',
			['tokens'],
			() => new Map(this.store.rows('tokens').map((t) => [`${t.chainId}:${t.address}`, t]))
		);

		const exposures = buildExposures(
			this.getOpenPositions(),
			(chainId, address) => {
				const token = tokens.get(`${chainId}:${address}`);
				return { name: token?.name ?? '', symbol: token?.symbol ?? '' };
			},
			{ equity: fps.reserve.equity, fpsPrice: fps.token.price, fpsTotalSupply: fps.token.totalSupply }
		);

		const theta = exposures.reduce((total, e) => total + e.mint.totalTheta, 0);
		const thetaPerToken = theta / fps.token.totalSupply;

		return {
			general: {
				balanceInReserve: fps.reserve.balance,
				mintersContribution: fps.reserve.minter,
				equityInReserve: fps.reserve.equity,
				fpsPrice: fps.token.price,
				fpsTotalSupply: fps.token.totalSupply,
				thetaFromPositions: theta,
				thetaPerToken,
				earningsPerAnnum: theta * 365,
				earningsPerToken: thetaPerToken * 365,
				priceToEarnings: fps.token.price / (thetaPerToken * 365),
				priceToBookValue: 3,
			},
			exposures,
		};
	}

	getFpsEarnings(): ApiAnalyticsFpsEarnings {
		const fps = this.getFpsInfo();
		const revenue = this.getMintingRevenue().totals;
		const keyValues = this.store.rows('commonEcosystems');
		const total = (id: string) =>
			sum(
				keyValues.filter((k) => k.id === id),
				(k) => k.amount
			);

		const positionProposalFees = POSITION_PROPOSAL_FEE * this.store.rows('positions').filter((p) => p.isOriginal).length;
		const minterProposalFees = toNumber(sum(this.store.rows('frankencoinMinters'), (m) => m.applicationFee));
		// accumulated as amount * fee in ppm
		const investFees = Number(formatUnits(total('Equity:InvestedFeePaidPPM'), 18 + 6));
		const redeemFees = Number(formatUnits(total('Equity:RedeemedFeePaidPPM'), 18 + 6));
		const fcsRedemptionFees = toNumber(sum(this.store.rows('fCSFeeDailys'), (d) => d.amount));
		// savings interest is paid out through Loss events, so it is part of the total losses and not additive to them
		const savingsInterestCosts = toNumber(sum(this.store.rows('savingsStatuss'), (s) => s.interest));

		const challengeProfits = revenue.Challenge.excessProfit + revenue.Challenge.reserveReleased;
		const forcedSaleProfits = revenue.ForcedSale.excessProfit + revenue.ForcedSale.reserveReleased;
		const challengeLosses = revenue.Challenge.lossCovered;
		const forcedSaleLosses = revenue.ForcedSale.lossCovered;

		const otherProfitClaims = fps.earnings.profit - positionProposalFees - minterProposalFees - challengeProfits - forcedSaleProfits;
		const otherContributions =
			fps.reserve.equity -
			minterProposalFees -
			investFees -
			redeemFees -
			fcsRedemptionFees -
			positionProposalFees -
			otherProfitClaims;

		return {
			minterProposalFees,
			investFees,
			redeemFees,
			fcsRedemptionFees,
			positionProposalFees,
			challengeProfits,
			forcedSaleProfits,
			otherProfitClaims,
			otherContributions,

			savingsInterestCosts,
			challengeLosses,
			forcedSaleLosses,
			otherLossClaims: fps.earnings.loss - savingsInterestCosts - challengeLosses - forcedSaleLosses,
		};
	}

	getMintingRevenue(): ApiMintingRevenue {
		return this.store.derive('analytics.mintingRevenue', ['mintingRevenueDailys'], () =>
			buildMintingRevenue(this.store.rows('mintingRevenueDailys'))
		);
	}

	private getFpsInfo() {
		const info = this.fps.getEcosystemFpsInfo();
		if (!info) throw new ServiceUnavailableException('FPS information is not loaded yet');
		return info;
	}

	/** Positions with collateral that are neither closed nor denied */
	private getOpenPositions(): ExposurePosition[] {
		return this.store.derive('analytics.openPositions', ['positions', 'positionAggregates'], () => {
			const baseRates = new Map(
				this.store
					.rows('positionAggregates')
					.filter((a) => a.version === 2)
					.map((a) => [a.chainId, a.baseRatePPM])
			);

			return this.store
				.rows('positions')
				.filter((p) => !p.closed && !p.denied && BigInt(p.collateralBalance) > 0n)
				.map((p) => ({
					chainId: p.chainId,
					collateral: p.collateral,
					isOriginal: p.isOriginal,
					minted: p.minted,
					limitForClones: p.limitForClones,
					reserveContribution: p.reserveContribution,
					annualInterestPPM: p.version === 2 ? (baseRates.get(p.chainId) ?? 0) + p.riskPremiumPPM : p.annualInterestPPM,
				}));
		});
	}
}
