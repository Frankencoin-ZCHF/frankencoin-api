import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MAX_LIMIT, DEFAULT_LIMIT, parseInteger, parseLimit } from 'modules/ecosystem/ecosystem.params';
import { toCsv } from './analytics.math';
import { AnalyticsService } from './analytics.service';
import {
	AnalyticsDailyLog,
	ApiAnalyticsCollateralExposure,
	ApiAnalyticsFpsEarnings,
	ApiAnalyticsProfitLossLog,
	ApiMintingRevenue,
} from './analytics.types';

@ApiTags('Analytics Controller')
@Controller('analytics')
export class AnalyticsController {
	constructor(private readonly analytics: AnalyticsService) {}

	@Get('profitLoss')
	@ApiOperation({
		summary: 'Get profit and loss events, newest first',
		description:
			'One page of profit and loss events. Pass `next` as `after` to get the following page. ' +
			'`count`, `profits` and `losses` run per chain. Sidechain results reach the reserve when they are settled.',
	})
	@ApiQuery({ name: 'chainId', required: false, type: Number })
	@ApiQuery({ name: 'limit', required: false, type: Number, description: `1 to ${MAX_LIMIT}, default ${DEFAULT_LIMIT}` })
	@ApiQuery({ name: 'after', required: false, description: 'Cursor of the previous page' })
	getProfitLossLog(
		@Query('chainId') chainId?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Promise<ApiAnalyticsProfitLossLog> {
		return this.analytics.getProfitLossLog({ chainId: parseInteger('chainId', chainId), limit: parseLimit(limit), after });
	}

	@Get('daily')
	@ApiOperation({
		summary: 'Get daily ecosystem values',
		description:
			'Equity pool, FPS and savings per day with activity, ascending, over all chains. Amounts are in wei. ' +
			'`realizedNetEarnings` is inflow minus outflow of the last 365 days.',
	})
	@ApiQuery({ name: 'from', required: false, type: Number, description: 'Unix timestamp in seconds, inclusive' })
	@ApiQuery({ name: 'to', required: false, type: Number, description: 'Unix timestamp in seconds, inclusive' })
	getDailyLog(@Query('from') from?: string, @Query('to') to?: string): AnalyticsDailyLog[] {
		return this.analytics.getDailyLog(parseInteger('from', from), parseInteger('to', to));
	}

	@Get('daily/csv')
	@Header('content-type', 'text/csv; charset=utf-8')
	@ApiOperation({ summary: 'Get daily ecosystem values as CSV', description: 'As `daily`, with amounts in units instead of wei.' })
	@ApiQuery({ name: 'from', required: false, type: Number })
	@ApiQuery({ name: 'to', required: false, type: Number })
	getDailyLogCsv(@Query('from') from?: string, @Query('to') to?: string): string {
		return toCsv(this.getDailyLog(from, to));
	}

	@Get('fps/exposure')
	@ApiOperation({
		summary: 'Get the exposure of the reserve per collateral',
		description: 'Reserve figures and, per collateral, the open positions, their interest and the effect of losing the collateral.',
	})
	getExposure(): ApiAnalyticsCollateralExposure {
		return this.analytics.getCollateralExposure();
	}

	@Get('fps/earnings')
	@ApiOperation({
		summary: 'Get the sources of the equity pool',
		description: 'Fees, profits and losses of the equity pool by source, in ZCHF.',
	})
	getEarnings(): ApiAnalyticsFpsEarnings {
		return this.analytics.getFpsEarnings();
	}

	@Get('mintingRevenue')
	@ApiOperation({
		summary: 'Get equity revenue from challenges and forced sales',
		description:
			'Per day, hub (V1/V2) and kind (Challenge/ForcedSale): excess profit sent to equity, reserve released into equity ' +
			'and loss covered by equity (in ZCHF), plus totals per kind. net = excessProfit + reserveReleased - lossCovered.',
	})
	getMintingRevenue(): ApiMintingRevenue {
		return this.analytics.getMintingRevenue();
	}
}
