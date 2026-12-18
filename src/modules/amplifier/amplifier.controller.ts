import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { isAddress } from 'viem';
import { decodeCursor } from 'modules/transfer/transfer.cursor';
import { normalizeAddress } from 'utils/format';
import { AmplifierService } from './amplifier.service';
import { AmplifierPositionQuery, AmplifierQuery, ApiAmplifierActivity } from './amplifier.types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

function address(name: string, value?: string): string | undefined {
	if (value === undefined || value === '') return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`Invalid ${name}`);
	return normalizeAddress(value);
}

function integer(name: string, value?: string): number | undefined {
	if (value === undefined || value === '') return undefined;
	if (!/^\d+$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
	return Number(value);
}

@ApiTags('Amplifier Controller')
@Controller('amplifier')
export class AmplifierController {
	constructor(private readonly amplifier: AmplifierService) {}

	@Get()
	@ApiOperation({
		summary: 'All UniswapAmplifier minters with a live valuation',
		description:
			'Contract parameters, borrowed ZCHF and the value of the Uniswap v3 liquidity backing it, computed from the current ' +
			'pool price (slot0) and the live liquidity of every amplified position. Uncollected fees are excluded. ' +
			'Pool reads are cached for one minute, `asOf` is the time of the price.',
	})
	getAmplifiers(): Promise<AmplifierQuery[]> {
		return this.amplifier.getAmplifiers();
	}

	@Get('positions')
	@ApiOperation({ summary: 'Amplified positions with their current token amounts, newest first' })
	@ApiQuery({ name: 'amplifier', required: false })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'owner', required: false })
	getPositions(
		@Query('amplifier') amplifier?: string,
		@Query('chainId') chainId?: string,
		@Query('owner') owner?: string
	): Promise<AmplifierPositionQuery[]> {
		return this.amplifier.getPositions({
			amplifier: address('amplifier', amplifier),
			chainId: integer('chainId', chainId),
			owner: address('owner', owner),
		});
	}

	@Get('activity')
	@ApiOperation({ summary: 'Mint and Burn log, newest first', description: 'Returns { items, next }.' })
	@ApiQuery({ name: 'amplifier', required: false })
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'position', required: false })
	@ApiQuery({ name: 'limit', required: false, description: `Default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}` })
	@ApiQuery({ name: 'after', required: false })
	getActivity(
		@Query('amplifier') amplifier?: string,
		@Query('chainId') chainId?: string,
		@Query('position') position?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): ApiAmplifierActivity {
		const cursor = after ? decodeCursor(after) : undefined;
		if (after && !cursor) throw new BadRequestException('Invalid after');

		return this.amplifier.getActivity(
			{ amplifier: address('amplifier', amplifier), chainId: integer('chainId', chainId), position: address('position', position) },
			Math.min(Math.max(integer('limit', limit) ?? DEFAULT_LIMIT, 1), MAX_LIMIT),
			cursor
		);
	}
}
