import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseAddress } from 'modules/positions/positions.utils';
import { PricesHistoryService } from './prices.history.service';
import { PriceHistoryQuery, PriceHistoryRatio } from './prices.types';

@ApiTags('Prices Controller')
@Controller('prices/history')
export class PricesHistoryController {
	constructor(private readonly history: PricesHistoryService) {}

	@Get()
	@ApiOperation({ summary: 'Daily price history in CHF of every token, keys of history are milliseconds' })
	getHistory(): PriceHistoryQuery[] {
		return Object.values(this.history.getHistory());
	}

	@Get('ratio')
	@ApiOperation({ summary: 'Daily collateral ratio of the system' })
	getRatio(): PriceHistoryRatio {
		return this.history.getRatio();
	}

	@Get(':address')
	@ApiOperation({ summary: 'Daily price history of one token' })
	getByContract(@Param('address') address: string): PriceHistoryQuery {
		const entry = this.history.getHistoryByContract(parseAddress(address));
		if (!entry) throw new NotFoundException('no price history for this token');
		return entry;
	}
}
