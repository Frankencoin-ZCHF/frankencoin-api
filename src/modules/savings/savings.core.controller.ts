import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { SavingsCoreService } from './savings.core.service';
import { ApiSavingsAccounts, ApiSavingsActivity, ApiSavingsInfo } from './savings.core.types';
import { address, integer, pageLimit } from './savings.query';

@ApiTags('Savings Controller')
@Controller('savings')
export class SavingsCoreController {
	constructor(private readonly savings: SavingsCoreService) {}

	@Get()
	@ApiOperation({ summary: 'Savings modules of all chains with totals' })
	getInfo(): ApiSavingsInfo {
		return this.savings.getInfo();
	}

	@Get('accounts')
	@ApiOperation({ summary: 'Savings balances, biggest first', description: 'Returns { items, next }.' })
	@ApiQuery({ name: 'account', required: false })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'module', required: false })
	@ApiQuery({ name: 'limit', required: false, description: 'Default 100, max 1000' })
	@ApiQuery({ name: 'after', required: false })
	getAccounts(
		@Query('account') account?: string,
		@Query('chainId') chainId?: string,
		@Query('module') module?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): ApiSavingsAccounts {
		return this.savings.getAccounts(
			{ account: address('account', account), chainId: integer('chainId', chainId), module: address('module', module) },
			pageLimit(limit),
			integer('after', after) ?? 0
		);
	}

	@Get('activity')
	@ApiOperation({ summary: 'Savings activity, newest first', description: 'Returns { items, next }.' })
	@ApiQuery({ name: 'account', required: false })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'module', required: false })
	@ApiQuery({ name: 'limit', required: false, description: 'Default 100, max 1000' })
	@ApiQuery({ name: 'after', required: false })
	getActivity(
		@Query('account') account?: string,
		@Query('chainId') chainId?: string,
		@Query('module') module?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): Promise<ApiSavingsActivity> {
		if (after && !/^[A-Za-z0-9+/=_-]+$/.test(after)) throw new BadRequestException('Invalid after');

		return this.savings.getActivity(
			{ account: address('account', account), chainId: integer('chainId', chainId), module: address('module', module) },
			pageLimit(limit),
			after || undefined
		);
	}
}
