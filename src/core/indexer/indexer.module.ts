import { Global, Module } from '@nestjs/common';
import { IndexerClient } from './indexer.client';
import { IndexerStore } from './indexer.store';
import { StatusController } from './status.controller';

@Global()
@Module({
	controllers: [StatusController],
	providers: [IndexerClient, IndexerStore],
	exports: [IndexerClient, IndexerStore],
})
export class IndexerModule {}
