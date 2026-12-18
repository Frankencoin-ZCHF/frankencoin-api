import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { isAddress } from 'viem';
import { normalizeAddress } from 'utils/format';
import { decodeCursor } from './transfer.cursor';
import { TransferReferenceService } from './transfer.reference.service';
import { ApiTransferReferencePage, TransferReferenceQuery } from './transfer.reference.types';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

function integer(name: string, value?: string): number | undefined {
	if (value === undefined || value === '') return undefined;
	if (!/^\d+$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
	return Number(value);
}

function address(name: string, value?: string): string | undefined {
	if (value === undefined || value === '') return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`Invalid ${name}`);
	return normalizeAddress(value);
}

@ApiTags('Transfer Controller')
@Controller('transfer/reference')
export class TransferReferenceController {
	constructor(private readonly transfer: TransferReferenceService) {}

	@Get()
	@ApiOperation({
		summary: 'ZCHF transfers with a reference message, newest first',
		description: 'Returns { items, next }. Pass `next` as `after` for the following page.',
	})
	@ApiQuery({ name: 'chainId', required: false })
	@ApiQuery({ name: 'from', required: false })
	@ApiQuery({ name: 'to', required: false })
	@ApiQuery({ name: 'reference', required: false, description: 'Exact reference text' })
	@ApiQuery({ name: 'start', required: false, description: 'Unix seconds, inclusive' })
	@ApiQuery({ name: 'end', required: false, description: 'Unix seconds, exclusive' })
	@ApiQuery({ name: 'limit', required: false, description: `Default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}` })
	@ApiQuery({ name: 'after', required: false })
	getPage(
		@Query('chainId') chainId?: string,
		@Query('from') from?: string,
		@Query('to') to?: string,
		@Query('reference') reference?: string,
		@Query('start') start?: string,
		@Query('end') end?: string,
		@Query('limit') limit?: string,
		@Query('after') after?: string
	): ApiTransferReferencePage {
		const cursor = after ? decodeCursor(after) : undefined;
		if (after && !cursor) throw new BadRequestException('Invalid after');

		return this.transfer.getPage(
			{
				chainId: integer('chainId', chainId),
				from: address('from', from),
				to: address('to', to),
				reference,
				start: integer('start', start),
				end: integer('end', end),
			},
			Math.min(Math.max(integer('limit', limit) ?? DEFAULT_LIMIT, 1), MAX_LIMIT),
			cursor
		);
	}

	@Get(':chainId/:count')
	@ApiOperation({ summary: 'One transfer reference by its running number on a chain' })
	getByCount(@Param('chainId') chainId: string, @Param('count') count: string): TransferReferenceQuery {
		const reference = this.transfer.getByCount(integer('chainId', chainId), integer('count', count));
		if (!reference) throw new NotFoundException('Transfer reference not found');
		return reference;
	}
}
