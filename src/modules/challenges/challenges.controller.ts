import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Paginated } from 'modules/positions/positions.types';
import { parseAddress, parseEnum, parseInteger } from 'modules/positions/positions.utils';
import { ChallengesService } from './challenges.service';
import { BidQuery, CHALLENGE_STATUS, ChallengeQuery } from './challenges.types';

@ApiTags('Challenges Controller')
@Controller('challenges')
export class ChallengesController {
	constructor(private readonly challenges: ChallengesService) {}

	@Get()
	@ApiOperation({ summary: 'Challenges of both versions, newest first, with phase and auction price of the active ones' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'position', required: false })
	@ApiQuery({ name: 'challenger', required: false })
	@ApiQuery({ name: 'status', required: false, enum: CHALLENGE_STATUS })
	getChallenges(
		@Query('chainId') chainId?: string,
		@Query('position') position?: string,
		@Query('challenger') challenger?: string,
		@Query('status') status?: string
	): ChallengeQuery[] {
		return this.challenges.getChallenges({
			chainId: parseInteger(chainId, 'chainId'),
			position: parseAddress(position, 'position'),
			challenger: parseAddress(challenger, 'challenger'),
			status: parseEnum(status, 'status', CHALLENGE_STATUS),
		});
	}

	@Get('bids')
	@ApiOperation({ summary: 'Bids, newest first' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'position', required: false })
	@ApiQuery({ name: 'number', required: false, description: 'challenge number' })
	@ApiQuery({ name: 'bidder', required: false })
	@ApiQuery({ name: 'limit', required: false })
	@ApiQuery({ name: 'after', required: false })
	getBids(
		@Query('chainId') chainId?: string,
		@Query('position') position?: string,
		@Query('number') number?: string,
		@Query('bidder') bidder?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Paginated<BidQuery> {
		return this.challenges.getBids(
			{
				chainId: parseInteger(chainId, 'chainId'),
				position: parseAddress(position, 'position'),
				number: parseInteger(number, 'number'),
				bidder: parseAddress(bidder, 'bidder'),
			},
			parseInteger(limit, 'limit'),
			after
		);
	}
}
