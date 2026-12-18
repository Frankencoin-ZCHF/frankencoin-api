import { BadRequestException } from '@nestjs/common';
import { Address, isAddress } from 'viem';
import { normalizeAddress } from 'utils/format';

// Parsing of query parameters. All return undefined for a parameter that is not given and answer 400 for an invalid one.

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;

export function parseInteger(name: string, value?: string): number | undefined {
	if (value === undefined) return undefined;
	if (!/^\d{1,10}$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
	return Number(value);
}

export function parseAddress(name: string, value?: string): Address | undefined {
	if (value === undefined) return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`Invalid ${name}`);
	return normalizeAddress(value);
}

export function parseLimit(value?: string): number {
	const limit = parseInteger('limit', value) ?? DEFAULT_LIMIT;
	if (limit < 1 || limit > MAX_LIMIT) throw new BadRequestException('Invalid limit');
	return limit;
}
