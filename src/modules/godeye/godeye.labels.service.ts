import { Injectable, Logger } from '@nestjs/common';
import { ADDRESS } from '@frankencoin/zchf';
import { IndexerStore } from 'core/indexer/indexer.store';
import { GodEyeAddressBookEntry, GodEyeKind, GodEyeLabel } from './godeye.types';
import addressbook from './godeye.addressbook.json';
import { ZERO } from './godeye.ledger.service';

/** protocol address book keys -> display label and node kind */
const BOOK: Record<string, GodEyeLabel> = {
	frankencoin: { label: 'Frankencoin (reserve)', kind: 'equity' },
	equity: { label: 'Equity (FPS)', kind: 'equity' },
	wFPS: { label: 'Wrapped FPS', kind: 'equity' },
	fcs: { label: 'FCS vault', kind: 'equity' },
	uniswapPoolV3ZCHFUSDT: { label: 'Uniswap V3 ZCHF/USDT', kind: 'dex' },
	mintingHubV1: { label: 'MintingHub V1', kind: 'minter' },
	mintingHubV2: { label: 'MintingHub V2', kind: 'minter' },
	positionFactoryV1: { label: 'Position Factory V1', kind: 'minter' },
	positionFactoryV2: { label: 'Position Factory V2', kind: 'minter' },
	rollerV2: { label: 'Position Roller', kind: 'minter' },
	cloneHelper: { label: 'Clone Helper', kind: 'minter' },
	savingsV2: { label: 'Savings V2', kind: 'savings' },
	savingsReferral: { label: 'Savings (Referral)', kind: 'savings' },
	svZCHF: { label: 'svZCHF vault', kind: 'savings' },
	stablecoinBridgeXCHF: { label: 'Bridge XCHF', kind: 'bridge' },
	stablecoinBridgeVCHF: { label: 'Bridge VCHF', kind: 'bridge' },
	stablecoinBridgeCHFAU: { label: 'Bridge CHFAU', kind: 'bridge' },
	xchfToken: { label: 'XCHF', kind: 'contract' },
	vchfToken: { label: 'VCHF', kind: 'contract' },
	chfauToken: { label: 'CHFAU', kind: 'contract' },
	ccipTokenPool: { label: 'CCIP Token Pool', kind: 'bridge' },
	ccipBridgeAccounting: { label: 'CCIP Bridge Accounting', kind: 'bridge' },
	ccipRouter: { label: 'CCIP Router', kind: 'bridge' },
	uniswapAmplifier: { label: 'Uniswap Amplifier', kind: 'minter' },
	uniswapAmplifierPositionImplementation: { label: 'Amplifier Position', kind: 'minter' },
	transferReference: { label: 'Transfer Reference', kind: 'contract' },
	transferWithAuthorization: { label: 'Transfer With Authorization', kind: 'contract' },
	mainnetVotes: { label: 'Mainnet Votes', kind: 'contract' },
	bridgedVotes: { label: 'Votes (bridged)', kind: 'contract' },
	governanceFactory: { label: 'Governance Factory', kind: 'contract' },
	interestGovernance: { label: 'Interest Governance', kind: 'contract' },
	minterGovernance: { label: 'Minter Governance', kind: 'contract' },
	ccipGovernance: { label: 'CCIP Governance', kind: 'contract' },
	ccipBridgedFrankencoin: { label: 'Frankencoin (bridged ZCHF)', kind: 'equity' },
	ccipBridgedGovernance: { label: 'Governance token (bridged)', kind: 'equity' },
	ccipBridgedSavings: { label: 'Savings Module (multichain)', kind: 'savings' },
	ccipAdmin: { label: 'CCIP Admin', kind: 'bridge' },
	ccipGovernanceSender: { label: 'CCIP Governance Sender', kind: 'bridge' },
	ccipLeadrateSender: { label: 'CCIP Leadrate Sender', kind: 'bridge' },
	ccipTokenAdminRegistry: { label: 'CCIP Token Admin Registry', kind: 'bridge' },
	ccipRmnProxy: { label: 'CCIP RMN Proxy', kind: 'bridge' },
	CCIPWrapper: { label: 'CCIP Wrapper', kind: 'bridge' },
	bridgePolygonFrankencoin: { label: 'Bridge Polygon ZCHF', kind: 'bridge' },
	bridgePolygonWfps: { label: 'Bridge Polygon WFPS', kind: 'bridge' },
	bridgeArbitrumFrankencoin: { label: 'Bridge Arbitrum ZCHF', kind: 'bridge' },
	bridgeOptimismFrankencoin: { label: 'Bridge Optimism ZCHF', kind: 'bridge' },
	linkToken: { label: 'LINK token', kind: 'contract' },
	chainlinkOCR2Aggregator: { label: 'Chainlink OCR2 Aggregator', kind: 'contract' },
};

/** well known external counterparties that show up in the transfer graph */
const EXTERNAL: Record<string, GodEyeLabel> = {
	'0x000000000004444c5dc75cb358380d2e3de08a90': { label: 'Uniswap V4 PoolManager', kind: 'dex' },
};

/** authorized minters carry a free-text application message, it tells what a module really is (savings, bridge, ...) */
const MINTER_KINDS: [RegExp, GodEyeKind][] = [
	[/saving/i, 'savings'],
	[/bridge|token ?pool|accounting|multichain|ccip/i, 'bridge'],
	[/transfer|authorization|utility/i, 'contract'],
];

/** kinds a curated entry may use ('mint' is the zero address, 'others' is the aggregated rest of the network) */
const BOOK_KINDS: GodEyeKind[] = ['wallet', 'position', 'minter', 'savings', 'equity', 'bridge', 'dex', 'exchange', 'contract'];

@Injectable()
export class GodEyeLabelsService {
	private readonly logger = new Logger(this.constructor.name);
	private book: GodEyeAddressBookEntry[] = [];
	private bookByChain = new Map<string, GodEyeLabel>();
	private bookByAddress = new Map<string, GodEyeLabel>();
	private statics = new Map<string, GodEyeLabel>();

	constructor(private readonly store: IndexerStore) {
		this.buildStatics();
		this.loadAddressBook();
	}

	/** curated entries from godeye.addressbook.json, invalid rows are skipped with a warning */
	private loadAddressBook() {
		for (const raw of addressbook as any[]) {
			const address = String(raw?.address || '').toLowerCase();
			const chainId = Number(raw?.chainId);
			if (!/^0x[0-9a-f]{40}$/.test(address) || !Number.isInteger(chainId) || !raw?.label || !BOOK_KINDS.includes(raw?.kind)) {
				this.logger.warn(`Skipping invalid address book entry: ${JSON.stringify(raw)}`);
				continue;
			}
			const key = `${chainId}:${address}`;
			if (this.bookByChain.has(key)) {
				this.logger.warn(`Duplicate address book entry ${key}, keeping the first`);
				continue;
			}
			const label = { label: String(raw.label), kind: raw.kind as GodEyeKind };
			this.book.push({ chainId, address, ...label });
			this.bookByChain.set(key, label);
			if (!this.bookByAddress.has(address)) this.bookByAddress.set(address, label);
		}
	}

	getAddressBook(chainId?: number): GodEyeAddressBookEntry[] {
		return chainId ? this.book.filter((e) => e.chainId === chainId) : this.book;
	}

	private buildStatics() {
		this.statics.set(ZERO, { label: 'Mint / Burn', kind: 'mint' });
		for (const [a, l] of Object.entries(EXTERNAL)) this.statics.set(a, l);
		for (const chain of Object.values(ADDRESS as Record<string, Record<string, any>>)) {
			for (const [name, value] of Object.entries(chain)) {
				const l = BOOK[name];
				if (!l || typeof value !== 'string' || !value.startsWith('0x')) continue;
				const a = value.toLowerCase();
				if (!this.statics.has(a)) this.statics.set(a, l);
			}
		}
	}

	/** minters and positions known to the indexer, empty until it is loaded */
	private dynamic(): Map<string, GodEyeLabel> {
		const tables = ['frankencoinMinters', 'positions', 'tokens'] as const;
		if (!this.store.isLoaded(...tables)) return new Map();

		return this.store.derive('godeye.labels', [...tables], () => {
			const next = new Map<string, GodEyeLabel>();
			const minters = [...this.store.rows('frankencoinMinters')].sort((a, b) => Number(b.applyDate) - Number(a.applyDate));
			for (const m of minters) {
				if (next.has(m.minter)) continue;
				const msg = String(m.applyMessage || '')
					.replace(/\s+/g, ' ')
					.replace(/\*+$/, '')
					.trim()
					.slice(0, 60);
				const kind = MINTER_KINDS.find(([re]) => re.test(msg))?.[1] ?? 'minter';
				next.set(m.minter, { label: `${msg || `Minter ${m.minter.slice(0, 8)}`}${m.denyDate ? ' (denied)' : ''}`, kind });
			}

			const symbols = new Map(this.store.rows('tokens').map((t) => [`${t.chainId}:${t.address}`, t.symbol]));
			for (const p of this.store.rows('positions')) {
				const symbol = symbols.get(`${p.chainId}:${p.collateral}`) || '?';
				next.set(p.position, { label: `Position ${symbol} ${p.position.slice(2, 6)}`, kind: 'position' });
			}
			return next;
		});
	}

	/** curated address book (exact chain first, then the same address on any chain), then the protocol address book, then positions and minters */
	resolve(address: string, chainId?: number): GodEyeLabel {
		const a = address.toLowerCase();
		return (
			(chainId && this.bookByChain.get(`${chainId}:${a}`)) ||
			this.bookByAddress.get(a) ||
			this.statics.get(a) ||
			this.dynamic().get(a) || { label: null, kind: 'wallet' as GodEyeKind }
		);
	}
}
