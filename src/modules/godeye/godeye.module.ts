import { Module } from '@nestjs/common';
import { GodEyeController } from './godeye.controller';
import { GodEyeLabelsService } from './godeye.labels.service';
import { GodEyeLedgerService } from './godeye.ledger.service';
import { GodEyeService } from './godeye.service';

@Module({
	controllers: [GodEyeController],
	providers: [GodEyeLedgerService, GodEyeLabelsService, GodEyeService],
	exports: [GodEyeService],
})
export class GodEyeModule {}
