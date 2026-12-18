import { BadRequestException } from '@nestjs/common';
import { isAddress } from 'viem';
import { normalizeAddress } from 'utils/format';

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;

export function address(name: string, value?: string): string | undefined {
	if (value === undefined || value === '') return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`Invalid ${name}`);
	return normalizeAddress(value);
}

export function integer(name: string, value?: string): number | undefined {
	if (value === undefined || value === '') return undefined;
	if (!/^\d+$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
	return Number(value);
}

export function pageLimit(value?: string): number {
	return Math.min(Math.max(integer('limit', value) ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
}
