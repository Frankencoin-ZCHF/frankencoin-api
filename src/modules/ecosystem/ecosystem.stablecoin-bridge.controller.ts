import { BadRequestException, Controller, Get, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MAX_LIMIT, DEFAULT_LIMIT, parseAddress, parseInteger, parseLimit } from './ecosystem.params';
import { EcosystemStablecoinBridgeService } from './ecosystem.stablecoin-bridge.service';
import {
	ApiStablecoinBridgeEvents,
	STABLECOIN_BRIDGE_EVENT_KINDS,
	StablecoinBridge,
	StablecoinBridgeEventKind,
} from './ecosystem.stablecoin-bridge.types';

function parseKind(value?: string): StablecoinBridgeEventKind | undefined {
	if (value === undefined) return undefined;
	const kind = STABLECOIN_BRIDGE_EVENT_KINDS.find((k) => k === value);
	if (!kind) throw new BadRequestException('Invalid kind');
	return kind;
}

@ApiTags('Ecosystem Controller')
@Controller('ecosystem/stablecoin-bridge')
export class EcosystemStablecoinBridgeController {
	constructor(private readonly stablecoinBridge: EcosystemStablecoinBridgeService) {}

	@Get('list')
	@ApiOperation({
		summary: 'Get the state of all stablecoin swap bridges',
		description:
			'One entry per indexed bridge and chain with the outstanding minted amount, volumes and counters. ' +
			'All amounts are in ZCHF units (18 decimals). A bridge is listed from its first activity on. ' +
			'For version 1 bridges, volumes and counters are approximate, as they are derived from token transfers.',
	})
	getList(): StablecoinBridge[] {
		if (!this.stablecoinBridge.isLoaded()) throw new ServiceUnavailableException('Stablecoin bridges are not loaded yet');
		return this.stablecoinBridge.getList().list;
	}

	@Get('events')
	@ApiOperation({
		summary: 'Get stablecoin swap bridge events, newest first',
		description:
			'One page of Mint, Burn, Credit and Payout events. ' +
			'All amounts are in ZCHF units (18 decimals). To get the next page, pass `next` as `after` with the same filters. ' +
			'Version 1 bridges emit no events: their Mint and Burn entries are derived from token transfers and are approximate.',
	})
	@ApiQuery({ name: 'chainId', required: false, type: Number })
	@ApiQuery({ name: 'bridge', required: false, description: 'Bridge contract address' })
	@ApiQuery({ name: 'kind', required: false, enum: STABLECOIN_BRIDGE_EVENT_KINDS })
	@ApiQuery({ name: 'account', required: false, description: 'Account address' })
	@ApiQuery({ name: 'from', required: false, type: Number, description: 'Unix timestamp in seconds, inclusive' })
	@ApiQuery({ name: 'to', required: false, type: Number, description: 'Unix timestamp in seconds, exclusive' })
	@ApiQuery({ name: 'limit', required: false, type: Number, description: `1 to ${MAX_LIMIT}, default ${DEFAULT_LIMIT}` })
	@ApiQuery({ name: 'after', required: false, description: 'Cursor of the previous page' })
	getEvents(
		@Query('chainId') chainId?: string,
		@Query('bridge') bridge?: string,
		@Query('kind') kind?: string,
		@Query('account') account?: string,
		@Query('from') from?: string,
		@Query('to') to?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Promise<ApiStablecoinBridgeEvents> {
		return this.stablecoinBridge.getEvents({
			chainId: parseInteger('chainId', chainId),
			bridge: parseAddress('bridge', bridge),
			kind: parseKind(kind),
			account: parseAddress('account', account),
			from: parseInteger('from', from),
			to: parseInteger('to', to),
			limit: parseLimit(limit),
			after,
		});
	}
}
