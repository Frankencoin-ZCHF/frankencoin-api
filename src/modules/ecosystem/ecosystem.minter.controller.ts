import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { EcosystemMinterService } from './ecosystem.minter.service';
import { MinterQuery } from './ecosystem.minter.types';
import { parseInteger } from './ecosystem.params';

@ApiTags('Ecosystem Controller')
@Controller('ecosystem/minter')
export class EcosystemMinterController {
	constructor(private readonly minter: EcosystemMinterService) {}

	@Get('list')
	@ApiOperation({
		summary: 'Get minter proposals, newest first',
		description: 'Proposals to authorize new minting contracts, on all chains or on one with `chainId`.',
	})
	@ApiQuery({ name: 'chainId', required: false, type: Number })
	getList(@Query('chainId') chainId?: string): MinterQuery[] {
		return this.minter.getMinters(parseInteger('chainId', chainId));
	}
}
