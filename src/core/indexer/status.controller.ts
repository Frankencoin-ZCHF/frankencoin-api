import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IndexerStore } from './indexer.store';

@ApiTags('Status Controller')
@Controller('status')
export class StatusController {
	private readonly startedAt = Date.now();

	constructor(private readonly store: IndexerStore) {}

	@Get()
	@ApiOperation({ summary: 'API and indexer state: source, last check, and rows, age and errors per loaded table' })
	getStatus() {
		return {
			version: process.env.npm_package_version,
			uptime: Math.floor((Date.now() - this.startedAt) / 1000),
			indexer: this.store.status(),
		};
	}
}
