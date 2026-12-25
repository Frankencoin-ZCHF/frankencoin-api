import { forwardRef, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { DatabaseModule } from 'core/database/database.module';
import { AmplifierModule } from 'modules/amplifier/amplifier.module';
import { EcosystemModule } from 'modules/ecosystem/ecosystem.module';
import { PositionsModule } from 'modules/positions/positions.module';
import { HistoricalPriceSource } from './prices.historical.source';
import { PricesController } from './prices.controller';
import { PricesHistoryController } from './prices.history.controller';
import { PricesHistoryService } from './prices.history.service';
import { PricesService } from './prices.service';

@Module({
	imports: [HttpModule, DatabaseModule, PositionsModule, AmplifierModule, forwardRef(() => EcosystemModule)],
	controllers: [PricesController, PricesHistoryController],
	providers: [PricesService, PricesHistoryService, HistoricalPriceSource],
	exports: [PricesService, PricesHistoryService],
})
export class PricesModule {}
