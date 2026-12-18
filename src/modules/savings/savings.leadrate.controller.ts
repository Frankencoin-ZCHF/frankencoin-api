import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { SavingsLeadrateService } from './savings.leadrate.service';
import { LeadrateModule, LeadrateProposedQuery, LeadrateRateQuery } from './savings.leadrate.types';
import { address, integer } from './savings.query';

function byModule<T extends { chainId: number; module: string }>(rows: T[], chainId?: string, module?: string): T[] {
	const id = integer('chainId', chainId);
	const contract = address('module', module);
	return rows.filter((r) => (id === undefined || r.chainId === id) && (contract === undefined || r.module === contract));
}

@ApiTags('Savings Controller')
@Controller('savings/leadrate')
export class SavingsLeadrateController {
	constructor(private readonly leadrate: SavingsLeadrateService) {}

	@Get()
	@ApiOperation({
		summary: 'Current lead rate and latest proposal of every savings module',
		description: 'Rates are in PPM. `open` marks a proposal that is pending, not applied or not yet synced.',
	})
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'module', required: false })
	getModules(@Query('chainId') chainId?: string, @Query('module') module?: string): LeadrateModule[] {
		return byModule(this.leadrate.getModules(), chainId, module);
	}

	@Get('rates')
	@ApiOperation({ summary: 'History of approved lead rates, newest first' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'module', required: false })
	getRates(@Query('chainId') chainId?: string, @Query('module') module?: string): LeadrateRateQuery[] {
		return byModule(this.leadrate.getRates(), chainId, module);
	}

	@Get('proposals')
	@ApiOperation({ summary: 'History of lead rate proposals, newest first' })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'module', required: false })
	getProposals(@Query('chainId') chainId?: string, @Query('module') module?: string): LeadrateProposedQuery[] {
		return byModule(this.leadrate.getProposals(), chainId, module);
	}
}
