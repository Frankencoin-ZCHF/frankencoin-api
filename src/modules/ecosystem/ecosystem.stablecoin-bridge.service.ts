import { gql } from '@apollo/client/core';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PONDER_CLIENT } from 'app.config';
import {
	ApiStablecoinBridgeEvents,
	ApiStablecoinBridgeListing,
	StablecoinBridgeEventFilter,
	StablecoinBridgeHistoryQuery,
	StablecoinBridgeStatusQuery,
} from './ecosystem.stablecoin-bridge.types';

// Apollo adds `__typename` to every item, which is not part of the api response
function omitTypename<T>(item: T): T {
	const { __typename, ...rest } = item as T & { __typename?: string };
	return rest as T;
}

@Injectable()
export class EcosystemStablecoinBridgeService {
	private readonly logger = new Logger(this.constructor.name);
	private fetchedBridges: StablecoinBridgeStatusQuery[] = [];

	getList(): ApiStablecoinBridgeListing {
		return {
			num: this.fetchedBridges.length,
			list: this.fetchedBridges,
		};
	}

	async updateStablecoinBridges() {
		this.logger.debug('Updating stablecoin bridges');
		const response = await PONDER_CLIENT.query<{
			stablecoinBridgeStatuss: { items: StablecoinBridgeStatusQuery[] };
		}>({
			fetchPolicy: 'no-cache',
			query: gql`
				query {
					stablecoinBridgeStatuss(orderBy: "chainId", orderDirection: "asc", limit: 1000) {
						items {
							chainId
							bridge
							token
							version
							updated
							minted
							mintVolume
							burnVolume
							creditVolume
							payoutVolume
							mintCounter
							burnCounter
							creditCounter
							payoutCounter
						}
					}
				}
			`,
		}).catch((error) => {
			// keep serving the previously fetched bridges while the indexer is unavailable
			this.logger.warn(`Failed to fetch stablecoin bridges: ${error?.message ?? error}`);
			return null;
		});

		if (!response) return;

		if (!response.data?.stablecoinBridgeStatuss) {
			this.logger.warn('No stablecoin bridges found.');
			return;
		}

		this.fetchedBridges = response.data.stablecoinBridgeStatuss.items.map((b) => ({
			...omitTypename(b),
			updated: Number(b.updated),
			mintCounter: Number(b.mintCounter),
			burnCounter: Number(b.burnCounter),
			creditCounter: Number(b.creditCounter),
			payoutCounter: Number(b.payoutCounter),
		}));
	}

	async getEvents(filter: StablecoinBridgeEventFilter): Promise<ApiStablecoinBridgeEvents> {
		const { limit, after, from, to, ...equals } = filter;

		// Ponder treats a filter on `undefined` as `is null`, so only set what is given
		const where = Object.fromEntries(
			Object.entries({ ...equals, created_gte: from?.toString(), created_lt: to?.toString() }).filter(([, v]) => v !== undefined)
		);

		try {
			const response = await PONDER_CLIENT.query<{
				stablecoinBridgeHistorys: {
					items: StablecoinBridgeHistoryQuery[];
					pageInfo: ApiStablecoinBridgeEvents['pageInfo'];
				};
			}>({
				fetchPolicy: 'no-cache',
				query: gql`
					query StablecoinBridgeEvents($where: StablecoinBridgeHistoryFilter, $limit: Int, $after: String) {
						stablecoinBridgeHistorys(where: $where, orderBy: "created", orderDirection: "desc", limit: $limit, after: $after) {
							items {
								chainId
								txHash
								logIndex
								bridge
								kind
								account
								txFrom
								amount
								minted
								created
								blockheight
							}
							pageInfo {
								hasNextPage
								endCursor
							}
						}
					}
				`,
				variables: { where, limit, after: after ?? null },
			});

			const { items, pageInfo } = response.data.stablecoinBridgeHistorys;
			const list = items.map((e) => ({ ...omitTypename(e), created: Number(e.created), blockheight: Number(e.blockheight) }));

			return {
				num: list.length,
				list,
				pageInfo: { hasNextPage: pageInfo.hasNextPage, endCursor: pageInfo.endCursor },
			};
		} catch (error) {
			this.logger.warn(`Failed to fetch stablecoin bridge events: ${error}`);
			throw new ServiceUnavailableException('Stablecoin bridge events unavailable');
		}
	}
}
