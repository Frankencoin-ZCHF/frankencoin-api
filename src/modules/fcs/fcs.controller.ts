import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FcsService } from './fcs.service';
import { ApiFcsDiscount, ApiFcsFees, ApiFcsInfo } from './fcs.types';

@ApiTags('FCS Controller')
@Controller('fcs')
export class FcsController {
	constructor(private readonly fcs: FcsService) {}

	@Get('info')
	@ApiOperation({
		summary: 'Get FCS token information',
		description:
			'Returns: ApiFcsInfo, mainnet-only price (ask/bid), totalAssets, totalSupply, and binding status for the Frankencoin Share (FCS) token. ' +
			'FCS wraps FPS1 1:1, so its ask price tracks FPS1.price() directly; bid reflects the current redemption discount. ' +
			'All five reads are pinned to metadata.blockNumber. blockTimestamp (Unix seconds) is measurement time; fetchedAt (ISO) is refresh completion. The response is cached for 60 seconds and refreshed on request, independent of the indexer; if a refresh fails, the previous response is returned with its original block and timestamps. readStatus.bid distinguishes a failed bid fallback (0) from a successful zero quote.',
	})
	@ApiResponse({
		status: 200,
		description: 'Returns FCS token information',
		schema: {
			type: 'ApiFcsInfo',
			example: {
				erc20: { name: 'Frankencoin Share', symbol: 'FCS', decimals: 18 },
				chain: { chainId: 1, address: '0x0000000000000000000000000000000000000000' },
				metadata: {
					blockNumber: '26000000',
					blockHash: '0x' + 'ab'.repeat(32),
					blockTimestamp: 1794441600,
					fetchedAt: '2026-11-12T00:00:05.000Z',
					readStatus: { bid: 'available' },
				},
				token: { ask: 1234.49, bid: 1200.0, totalAssets: 500000, totalSupply: 405, isBinding: false },
			},
		},
	})
	getInfo(): Promise<ApiFcsInfo> {
		return this.fcs.getFcsInfo();
	}

	@Get('discount')
	@ApiOperation({
		summary: 'Get FCS redemption discount',
		description:
			'Returns: ApiFcsDiscount, the current marginal redemption discount factor and the recovery countdown until recent redemptions decay back to zero, ' +
			'so the frontend does not have to reimplement the bonding-curve math from FCSMintRedeem.sol.',
	})
	@ApiResponse({
		status: 200,
		description: 'Returns FCS discount information',
		schema: {
			type: 'ApiFcsDiscount',
			example: {
				discount: 0.92,
				recentlyRedeemed: '15000000000000000000',
				weightedRecentRedemptions: '9800000000000000000',
				redemptionAnchor: 1757260800,
				recoveryPeriodSeconds: 604800,
				recoveryCountdownSeconds: 349213,
			},
		},
	})
	getDiscount(): Promise<ApiFcsDiscount> {
		return this.fcs.getFcsDiscount();
	}

	@Get('fees')
	@ApiOperation({
		summary: 'Get FCS redemption fees per day',
		description:
			'Daily sum of the redemption fee (ZCHF in wei) that FCS pays into the Equity contract on every redemption, ' +
			'plus the total over all days. A day only appears if at least one redemption paid a non-zero fee.',
	})
	@ApiResponse({
		status: 200,
		description: 'Returns FCS redemption fees per day',
		schema: {
			type: 'ApiFcsFees',
			example: {
				total: '12500000000000000000',
				days: [{ date: '2026-10-08', timestamp: 1791417600, amount: '12500000000000000000', count: 3 }],
			},
		},
	})
	getFees(): ApiFcsFees {
		return this.fcs.getFcsFees();
	}
}
