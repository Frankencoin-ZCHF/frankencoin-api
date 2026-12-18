import { Controller, Get, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { EcosystemFrankencoinService } from './ecosystem.frankencoin.service';
import { ApiEcosystemFrankencoinInfo, ApiFrankencoinKeyValue, ApiFrankencoinSupply } from './ecosystem.frankencoin.types';
import { parseInteger } from './ecosystem.params';

@ApiTags('Ecosystem Controller')
@Controller('ecosystem/frankencoin')
export class EcosystemFrankencoinController {
	constructor(private readonly frankencoin: EcosystemFrankencoinService) {}

	@Get('info')
	@ApiOperation({
		summary: 'Get Frankencoin ecosystem information',
		description: 'ZCHF supply per chain and in total, its USD price, FPS token data and total value locked.',
	})
	getFrankencoinInfo(): ApiEcosystemFrankencoinInfo {
		if (!this.frankencoin.isLoaded()) throw new ServiceUnavailableException('Frankencoin information is not loaded yet');
		return this.frankencoin.getEcosystemFrankencoinInfo();
	}

	@Get('keyvalues')
	@ApiOperation({
		summary: 'Get Frankencoin key-value metrics',
		description: 'Counters and totals of the protocol, summed over all chains, or of one chain with `chainId`.',
	})
	@ApiQuery({ name: 'chainId', required: false, type: Number })
	getFrankencoinKeyValues(@Query('chainId') chainId?: string): ApiFrankencoinKeyValue[] {
		return this.frankencoin.getKeyValues(parseInteger('chainId', chainId));
	}

	@Get('totalsupply')
	@ApiOperation({
		summary: 'Get Frankencoin total supply history',
		description: 'One entry per day with a mint or burn, ascending, with the total supply and the allocation per chain ID.',
	})
	getTotalSupply(): ApiFrankencoinSupply[] {
		return this.frankencoin.getTotalSupply();
	}
}
