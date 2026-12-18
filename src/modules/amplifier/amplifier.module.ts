import { Module } from '@nestjs/common';
import { AmplifierController } from './amplifier.controller';
import { AmplifierService } from './amplifier.service';

@Module({
	controllers: [AmplifierController],
	providers: [AmplifierService],
	exports: [AmplifierService],
})
export class AmplifierModule {}
