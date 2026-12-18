import { BadRequestException } from '@nestjs/common';
import { Address, isAddress } from 'viem';
import { normalizeAddress } from 'utils/format';
import { Paginated } from './positions.types';

// --------------------------------------------------------------------------
// Query parameters

export function parseAddress(value: string | undefined, name = 'address'): Address | undefined {
	if (value === undefined) return undefined;
	if (!isAddress(value, { strict: false })) throw new BadRequestException(`${name} is not an address`);
	return normalizeAddress(value);
}

export function parseInteger(value: string | undefined, name: string): number | undefined {
	if (value === undefined) return undefined;
	if (!/^\d{1,15}$/.test(value)) throw new BadRequestException(`${name} is not a number`);
	return Number(value);
}

export function parseEnum<T extends string>(value: string | undefined, name: string, allowed: readonly T[]): T | undefined {
	if (value === undefined) return undefined;
	if (!allowed.includes(value as T)) throw new BadRequestException(`${name} has to be one of ${allowed.join(', ')}`);
	return value as T;
}

// --------------------------------------------------------------------------
// Pagination over an in memory list. The cursor is the key of the last returned item, so it stays
// valid when new items are prepended.

export const DEFAULT_PAGE_LIMIT = 100;
export const MAX_PAGE_LIMIT = 1000;

export function paginate<T>(items: readonly T[], key: (item: T) => string, limit?: number, after?: string): Paginated<T> {
	const size = limit ?? DEFAULT_PAGE_LIMIT;
	if (size < 1 || size > MAX_PAGE_LIMIT) throw new BadRequestException(`limit has to be between 1 and ${MAX_PAGE_LIMIT}`);

	let from = 0;
	if (after !== undefined) {
		from = items.findIndex((item) => key(item) === after) + 1;
		if (from === 0) throw new BadRequestException('unknown cursor');
	}

	const page = items.slice(from, from + size);
	return { items: page, next: from + size < items.length ? key(page[page.length - 1]) : null };
}
