import { IndexerTable, IndexerTables } from './indexer.types';

/** Change domains as the indexer reports them in `SyncState` */
export type SyncDomain =
	| 'amplifier'
	| 'bridges'
	| 'ccip'
	| 'challenges'
	| 'equity'
	| 'fcs'
	| 'leadrate'
	| 'minters'
	| 'positions'
	| 'roller'
	| 'savings'
	| 'tokens'
	| 'transfers'
	| 'votes';

type Dataset<T extends IndexerTable> = {
	/** reload when one of these changes on any chain, '*' for every change */
	domains: readonly SyncDomain[] | '*';
	/**
	 * Without: the table is reloaded as a whole. With: only rows from the last seen value of `cursor`
	 * (per chain, minus `overlap` for reorgs) are fetched and merged by `key`.
	 */
	append?: {
		cursor: keyof IndexerTables[T] & string;
		overlap: bigint;
		key: (row: IndexerTables[T]) => string;
	};
};

type Datasets = { [T in IndexerTable]?: Dataset<T> };

const TWO_DAYS = 2n * 86_400n;

// Tables held in memory. Large histories (transfers, savings activity, ...) are not replicated:
// query them on demand through `IndexerClient`.
export const DATASETS = {
	positions: { domains: ['positions'] },
	positionAggregates: { domains: ['positions', 'leadrate'] },
	positionCounters: { domains: ['positions'] },
	positionOwnerTransfers: { domains: ['positions'] },
	mintingUpdates: { domains: ['positions'] },
	mintingRevenueDailys: { domains: ['positions', 'challenges'] },
	challenges: { domains: ['challenges'] },
	challengeBids: { domains: ['challenges'] },
	tokens: { domains: ['positions', 'bridges', 'amplifier'] },
	frankencoinMinters: { domains: ['minters'] },
	frankencoinProfitLosss: {
		domains: ['minters', 'ccip'],
		append: { cursor: 'count', overlap: 100n, key: (r) => `${r.chainId}:${r.count}` },
	},
	commonEcosystems: { domains: '*' },
	eRC20Statuss: { domains: ['tokens'] },
	tokenSupplyDailys: {
		domains: ['tokens'],
		append: { cursor: 'day', overlap: TWO_DAYS, key: (r) => `${r.chainId}:${r.token}:${r.day}` },
	},
	ecosystemDailys: {
		domains: ['savings', 'minters', 'equity', 'ccip'],
		append: { cursor: 'day', overlap: TWO_DAYS, key: (r) => `${r.chainId}:${r.day}` },
	},
	transferReferences: {
		domains: ['transfers'],
		append: { cursor: 'count', overlap: 100n, key: (r) => `${r.chainId}:${r.count}` },
	},
	savingsStatuss: { domains: ['savings', 'leadrate'] },
	savingsMappings: { domains: ['savings'] },
	leadrateRateChangeds: { domains: ['leadrate'] },
	leadRateProposeds: { domains: ['leadrate'] },
	fCSFeeDailys: { domains: ['fcs'] },
	amplifierStatuss: { domains: ['amplifier'] },
	amplifierPositions: { domains: ['amplifier'] },
	amplifierActivitys: { domains: ['amplifier'] },
	cCIPAdminProposals: { domains: ['ccip'] },
	cCIPAdminChains: { domains: ['ccip'] },
	stablecoinBridgeStatuss: { domains: ['bridges'] },
	stablecoinBridgeHistorys: { domains: ['bridges'] },
} satisfies Datasets;

export type ReplicatedTable = keyof typeof DATASETS;
