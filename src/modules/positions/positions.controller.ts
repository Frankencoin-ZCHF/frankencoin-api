import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PositionsService } from './positions.service';
import {
	ApiOwnerDebt,
	ApiOwnerHistory,
	MintingUpdateQuery,
	OwnerTransferQuery,
	Paginated,
	POSITION_STATUS,
	PositionQuery,
} from './positions.types';
import { parseAddress, parseEnum, parseInteger } from './positions.utils';

@ApiTags('Positions Controller')
@Controller('positions')
export class PositionsController {
	constructor(private readonly positions: PositionsService) {}

	@Get()
	@ApiOperation({
		summary: 'Positions of both versions, newest first',
		description: 'status: open (with collateral), requested (started within 5 days or later), denied (within the last 5 days)',
	})
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'version', required: false, enum: ['1', '2'] })
	@ApiQuery({ name: 'owner', required: false })
	@ApiQuery({ name: 'collateral', required: false })
	@ApiQuery({ name: 'status', required: false, enum: POSITION_STATUS })
	getPositions(
		@Query('chainId') chainId?: string,
		@Query('version') version?: string,
		@Query('owner') owner?: string,
		@Query('collateral') collateral?: string,
		@Query('status') status?: string
	): PositionQuery[] {
		const v = parseEnum(version, 'version', ['1', '2']);
		return this.positions.getPositions({
			chainId: parseInteger(chainId, 'chainId'),
			version: v && Number(v),
			owner: parseAddress(owner, 'owner'),
			collateral: parseAddress(collateral, 'collateral'),
			status: parseEnum(status, 'status', POSITION_STATUS),
		});
	}

	@Get('mintingupdates')
	@ApiOperation({ summary: 'Minting updates, newest first. feePaid=true: only updates that charged a fee' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'position', required: false })
	@ApiQuery({ name: 'owner', required: false })
	@ApiQuery({ name: 'feePaid', required: false, enum: ['true', 'false'] })
	@ApiQuery({ name: 'limit', required: false })
	@ApiQuery({ name: 'after', required: false })
	getMintingUpdates(
		@Query('chainId') chainId?: string,
		@Query('position') position?: string,
		@Query('owner') owner?: string,
		@Query('feePaid') feePaid?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Paginated<MintingUpdateQuery> {
		return this.positions.getMintingUpdates(
			{
				chainId: parseInteger(chainId, 'chainId'),
				position: parseAddress(position, 'position'),
				owner: parseAddress(owner, 'owner'),
				feePaid: parseEnum(feePaid, 'feePaid', ['true', 'false']) === 'true',
			},
			parseInteger(limit, 'limit'),
			after
		);
	}

	@Get('transfers')
	@ApiOperation({ summary: 'Ownership transfers, newest first. owner matches the previous or the new owner' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'position', required: false })
	@ApiQuery({ name: 'owner', required: false })
	@ApiQuery({ name: 'limit', required: false })
	@ApiQuery({ name: 'after', required: false })
	getOwnerTransfers(
		@Query('chainId') chainId?: string,
		@Query('position') position?: string,
		@Query('owner') owner?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Paginated<OwnerTransferQuery> {
		return this.positions.getOwnerTransfers(
			{
				chainId: parseInteger(chainId, 'chainId'),
				position: parseAddress(position, 'position'),
				owner: parseAddress(owner, 'owner'),
			},
			parseInteger(limit, 'limit'),
			after
		);
	}

	@Get('owners/:address/debt')
	@ApiOperation({ summary: 'Debt (minted without reserve) of an owner at the end of each year' })
	getOwnerDebt(@Param('address') owner: string): ApiOwnerDebt {
		return this.positions.getOwnerDebt(parseAddress(owner));
	}

	@Get('owners/:address/history')
	@ApiOperation({ summary: 'Positions an owner held in each year' })
	getOwnerHistory(@Param('address') owner: string): ApiOwnerHistory {
		return this.positions.getOwnerHistory(parseAddress(owner));
	}

	// last, so the static routes above take precedence
	@Get(':address')
	@ApiOperation({ summary: 'One position' })
	@ApiQuery({ name: 'chainId', required: false })
	getPosition(@Param('address') address: string, @Query('chainId') chainId?: string): PositionQuery {
		const position = this.positions.getPosition(parseAddress(address), parseInteger(chainId, 'chainId'));
		if (!position) throw new NotFoundException('unknown position');
		return position;
	}
}
