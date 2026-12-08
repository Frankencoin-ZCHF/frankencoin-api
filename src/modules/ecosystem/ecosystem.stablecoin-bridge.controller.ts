import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Address, isAddress } from 'viem';
import { normalizeAddress } from 'utils/format';
import { EcosystemStablecoinBridgeService } from './ecosystem.stablecoin-bridge.service';
import {
	ApiStablecoinBridgeEvents,
	ApiStablecoinBridgeListing,
	STABLECOIN_BRIDGE_EVENT_KINDS,
	StablecoinBridgeEventKind,
} from './ecosystem.stablecoin-bridge.types';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

function parseInteger(name: string, value?: string): number | undefined {
	if (value === undefined) return undefined;
	if (!/^\d{1,10}$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
	return Number(value);
}

function parseAddress(name: string, value?: string): Address | undefined {
	if (value === undefined) return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`Invalid ${name}`);
	return normalizeAddress(value);
}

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
			'Returns: ApiStablecoinBridgeListing, one entry per indexed bridge and chain with the outstanding minted amount, volumes and counters. ' +
			'All amounts are in ZCHF units (18 decimals). A bridge is listed from its first activity on. ' +
			'For version 1 bridges, volumes and counters are approximate, as they are derived from token transfers.',
	})
	getList(): ApiStablecoinBridgeListing {
		return this.stablecoinBridge.getList();
	}

	@Get('events')
	@ApiOperation({
		summary: 'Get stablecoin swap bridge events, newest first',
		description:
			'Returns: ApiStablecoinBridgeEvents, one page of Mint, Burn, Credit and Payout events. ' +
			'All amounts are in ZCHF units (18 decimals). To get the next page, pass pageInfo.endCursor as `after` with the same filters. ' +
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
		const size = parseInteger('limit', limit) ?? DEFAULT_LIMIT;
		if (size < 1 || size > MAX_LIMIT) throw new BadRequestException('Invalid limit');

		return this.stablecoinBridge.getEvents({
			chainId: parseInteger('chainId', chainId),
			bridge: parseAddress('bridge', bridge),
			kind: parseKind(kind),
			account: parseAddress('account', account),
			from: parseInteger('from', from),
			to: parseInteger('to', to),
			limit: size,
			after,
		});
	}
}
