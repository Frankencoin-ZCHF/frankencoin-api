import { Controller, Get, NotFoundException, Param, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { parseAddress } from 'modules/positions/positions.utils';
import { ApiOwnerValueLocked, ApiPriceListing, ApiPriceMarketChart, PriceQueryCurrencies } from './prices.types';
import { PricesService } from './prices.service';

@ApiTags('Prices Controller')
@Controller('prices')
export class PricesController {
	constructor(private readonly pricesService: PricesService) {}

	@Get()
	@ApiOperation({ summary: 'Market prices of ZCHF, FPS and the collateral tokens. timestamp is in milliseconds' })
	getPrices(): ApiPriceListing {
		const prices = this.pricesService.getPrices();
		if (prices.length === 0) throw new ServiceUnavailableException('prices are not loaded yet');
		return prices;
	}

	@Get('ticker/:ticker')
	@ApiOperation({ summary: 'Price of a token by its symbol' })
	@ApiParam({ name: 'ticker', example: 'WBTC' })
	getTicker(@Param('ticker') ticker: string): PriceQueryCurrencies {
		const matching = this.getPrices().find((p) => p.symbol === ticker);
		if (!matching) throw new NotFoundException('unknown ticker');
		return matching.price;
	}

	@Get('owners/:address/value-locked')
	@ApiOperation({ summary: 'Value in CHF of the collateral of an owner at the end of each year' })
	getOwnerValueLocked(@Param('address') owner: string): ApiOwnerValueLocked {
		return this.pricesService.getOwnerValueLocked(parseAddress(owner));
	}

	@Get('market-chart')
	@ApiOperation({ summary: 'CoinGecko market chart of ZCHF and FPS in CHF, last 90 days' })
	getMarketChart(): ApiPriceMarketChart {
		return this.pricesService.getMarketChart();
	}
}
