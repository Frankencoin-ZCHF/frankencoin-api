import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';

// Core infrastructure
import { DatabaseModule } from 'core/database/database.module';
import { IndexerModule } from 'core/indexer/indexer.module';

// Config namespaces
import { appConfig, ponderConfig, viemConfig, coingeckoConfig } from 'config/index';

// Feature modules
import { AmplifierModule } from 'modules/amplifier/amplifier.module';
import { AnalyticsModule } from 'modules/analytics/analytics.module';
import { BridgeModule } from 'modules/bridge/bridge.module';
import { ChallengesModule } from 'modules/challenges/challenges.module';
import { EcosystemModule } from 'modules/ecosystem/ecosystem.module';
import { FcsModule } from 'modules/fcs/fcs.module';
import { GodEyeModule } from 'modules/godeye/godeye.module';
import { PositionsModule } from 'modules/positions/positions.module';
import { PricesModule } from 'modules/prices/prices.module';
import { ReportingModule } from 'modules/reporting/reporting.module';
import { SavingsModule } from 'modules/savings/savings.module';
import { TelegramModule } from 'integrations/telegram/telegram.module';
import { TransferModule } from 'modules/transfer/transfer.module';

@Module({
	imports: [
		// Framework
		ConfigModule.forRoot({
			isGlobal: true,
			load: [appConfig, ponderConfig, viemConfig, coingeckoConfig],
		}),
		ScheduleModule.forRoot(),

		// Core infrastructure
		DatabaseModule,
		IndexerModule,

		// Feature modules
		AmplifierModule,
		BridgeModule,
		PositionsModule,
		EcosystemModule,
		PricesModule,
		SavingsModule,
		ChallengesModule,
		TransferModule,
		AnalyticsModule,
		TelegramModule,
		FcsModule,
		ReportingModule,
		GodEyeModule,
	],
})
export class AppModule {}
