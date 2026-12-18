import type { OpenAPIObject } from '@nestjs/swagger';
import examples from './api.examples.json';

/** What every response shares. Shown at the top of the Swagger page. */
export const API_CONVENTIONS = [
	'**Conventions**',
	'- Amounts are decimal strings in the smallest unit of the token (`"1000000000000000000"` is 1 token with 18 decimals), safe for BigInt.',
	'- Timestamps are numbers in seconds, addresses are lowercase, `chainId` is part of every key.',
	'- A position `price` is scaled by `36 - collateralDecimals`.',
	'- Lists are arrays; long histories are paginated as `{ items, next }`, pass `next` as `after` for the next page.',
	'- V1 and V2 positions are merged and told apart by `version`. Closed and denied positions report no availability.',
	'- The examples are real responses, shortened to two items per list.',
].join('\n');

/**
 * Adds a stored response as example to every GET route that has none in its controller.
 * The examples are written by `yarn api:examples` from a running API, never by hand.
 */
export function applyExamples(document: OpenAPIObject, stored: Record<string, unknown> = examples): OpenAPIObject {
	for (const [path, item] of Object.entries(document.paths ?? {})) {
		const response = (item as any).get?.responses?.['200'];
		if (!response || !(path in stored)) continue;

		const content = (response.content ??= { 'application/json': {} });
		const json = (content['application/json'] ??= {});
		if (json.example !== undefined || json.examples) continue;

		json.example = stored[path];
		response.description ||= 'Example of a response, shortened';
	}
	return document;
}
