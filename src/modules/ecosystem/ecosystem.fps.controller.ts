import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { EcosystemFpsService } from './ecosystem.fps.service';
import { ApiEcosystemFpsInfo } from './ecosystem.fps.types';

@ApiTags('Ecosystem Controller')
@Controller('ecosystem/fps')
export class EcosystemFpsController {
	constructor(private readonly fps: EcosystemFpsService) {}

	@Get('info')
	@ApiOperation({
		summary: 'Get FPS ecosystem information',
		description: 'Price, supply, market cap, accumulated profits and losses and reserve of the Frankencoin Pool Share (FPS).',
	})
	getInfo(): ApiEcosystemFpsInfo {
		const info = this.fps.getEcosystemFpsInfo();
		if (!info) throw new ServiceUnavailableException('FPS information is not loaded yet');
		return info;
	}
}
