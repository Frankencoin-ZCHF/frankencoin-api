import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { IndexerClient } from 'core/indexer/indexer.client';
import { Address } from 'viem';
import { normalizeAddress } from 'utils/format';
import { TtlCache } from 'utils/ttl-cache';
import { ApiFpsYearlyRow, ReportingToken } from './reporting.types';

const CACHE_TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 20_000;

@Injectable()
export class ReportingService {
	private readonly logger = new Logger(this.constructor.name);
	private readonly cache = new TtlCache<ApiFpsYearlyRow[]>(CACHE_TTL_MS, { staleOnError: true });

	constructor(private readonly client: IndexerClient) {}

	async getFpsYearlyReport(address: Address, token: ReportingToken, year?: number): Promise<ApiFpsYearlyRow[]> {
		const account = normalizeAddress(address);
		const rows = await this.cache.getOrCompute(`${account}:${token}`, () => this.fetchReport(account, token));

		return year === undefined ? rows : rows.filter((r) => r.year === year);
	}

	/** The indexer computes the report from the earnings it recorded at every transfer. */
	private async fetchReport(account: Address, token: ReportingToken): Promise<ApiFpsYearlyRow[]> {
		try {
			const response = await fetch(`${this.client.url}/report/${account}?token=${token}`, {
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			if (!response.ok) throw new Error(`/report answered ${response.status}`);
			return (await response.json()) as ApiFpsYearlyRow[];
		} catch (error) {
			this.logger.warn(`Failed to fetch report: ${error?.message ?? error}`);
			throw new ServiceUnavailableException('Report unavailable');
		}
	}
}
