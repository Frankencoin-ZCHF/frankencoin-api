import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { EcosystemCollateralService } from './ecosystem.collateral.service';
import { ApiEcosystemCollateralList, ApiEcosystemCollateralStats } from './ecosystem.collateral.types';

@ApiTags('Ecosystem Controller')
@Controller('ecosystem/collateral')
export class EcosystemCollateralController {
	constructor(private readonly collateral: EcosystemCollateralService) {}

	@Get()
	@ApiOperation({ summary: 'Collateral tokens with their positions, details: /positions?collateral=' })
	getCollaterals(): ApiEcosystemCollateralList {
		return this.collateral.getCollateralList();
	}

	@Get('stats')
	@ApiOperation({ summary: 'Value locked, minted and limits per collateral, stablecoin bridges included' })
	getCollateralStats(): ApiEcosystemCollateralStats {
		const stats = this.collateral.getCollateralStats();
		if (!stats) throw new ServiceUnavailableException('collateral stats are not available yet');
		return stats;
	}
}
