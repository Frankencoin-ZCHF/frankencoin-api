import { mainnet } from 'viem/chains';
import { AnalyticsEquityTrade } from 'modules/analytics/analytics.types';
import { ApiCCIPChain, ApiCCIPProposal } from 'modules/bridge/bridge.types';
import { BidQuery, ChallengeQuery } from 'modules/challenges/challenges.types';
import { MinterQuery } from 'modules/ecosystem/ecosystem.minter.types';
import { MintingUpdateQuery, PositionQuery } from 'modules/positions/positions.types';
import { PriceQueryObjectArray } from 'modules/prices/prices.types';
import { LeadrateModule, LeadrateRateQuery } from 'modules/savings/savings.leadrate.types';
import { formatFloat } from 'utils/format';
import { Alert } from './alert.ledger';
import { BidTakenMessage } from './messages/BidTaken.message';
import { CCIPProposalMessage } from './messages/CCIPProposal.message';
import { CCIPProposalDeniedMessage } from './messages/CCIPProposalDenied.message';
import { CCIPProposalEnactedMessage } from './messages/CCIPProposalEnacted.message';
import { CCIPRateLimitMessage } from './messages/CCIPRateLimit.message';
import { ChallengeStartedMessage } from './messages/ChallengeStarted.message';
import { EquityInvestedMessage } from './messages/EquityInvested.message';
// import { EquityRedeemedMessage } from './messages/EquityRedeemed.message';
import { LeadrateChangedMessage } from './messages/LeadrateChanged.message';
import { LeadrateProposalMessage } from './messages/LeadrateProposal.message';
import { MinterProposalMessage } from './messages/MinterProposal.message';
import { MinterProposalVetoedMessage } from './messages/MinterProposalVetoed.message';
import { MintingUpdateMessage } from './messages/MintingUpdate.message';
import { PositionDeniedMessage } from './messages/PositionDenied.message';
import { PositionExpiredMessage } from './messages/PositionExpired.message';
import { PositionExpiringSoonMessage } from './messages/PositionExpiringSoon.message';
import { PositionProposalMessage } from './messages/PositionProposal.message';

const DAY = 86_400;
const EQUITY_MIN_ZCHF = 1000;

/** governance: governance subscribers, position: who watches the position, both: the two together */
export type Audience = { to: 'governance' } | { to: 'position' | 'both'; owner: string };

export type TelegramAlert = Alert & { audience: Audience; message: () => string };

const governance: Audience = { to: 'governance' };
const positionKey = (p: { chainId: number; position: string }) => `${p.chainId}:${p.position}`;

export function minterAlerts(minters: MinterQuery[]): TelegramAlert[] {
	return minters.flatMap((m) => {
		const key = `${m.chainId}:${m.minter}`;
		const alerts: TelegramAlert[] = [
			{ id: `minter:${key}:${m.applyDate}`, at: m.applyDate, audience: governance, message: () => MinterProposalMessage(m) },
		];
		if (m.denyDate) {
			alerts.push({
				id: `minter-veto:${key}:${m.denyDate}`,
				at: m.denyDate,
				audience: governance,
				message: () => MinterProposalVetoedMessage(m),
			});
		}
		return alerts;
	});
}

/** Proposals and applied changes of the mainnet savings modules, the other chains follow them */
export function leadrateAlerts(modules: LeadrateModule[], rates: LeadrateRateQuery[]): TelegramAlert[] {
	const current = modules.filter((m) => m.chainId === mainnet.id).map((m) => m.rate);
	const proposals = modules
		.filter((m) => m.chainId === mainnet.id && m.open && m.proposal)
		.map((m) => m.proposal)
		.map((p) => ({
			id: `leadrate-proposal:${p.chainId}:${p.module}:${p.count}`,
			at: p.created,
			audience: governance,
			message: () => LeadrateProposalMessage(p, current),
		}));
	const changes = rates
		.filter((r) => r.chainId === mainnet.id)
		.map((r) => ({
			id: `leadrate:${r.chainId}:${r.module}:${r.count}`,
			at: r.created,
			audience: governance,
			message: () => LeadrateChangedMessage(r),
		}));

	return [...proposals, ...changes];
}

/** `positions`: every position, the alert decides by its own dates whether it applies */
export function positionAlerts(positions: PositionQuery[], now: number): TelegramAlert[] {
	return positions.flatMap((p) => {
		const key = positionKey(p);
		const alerts: TelegramAlert[] = [];

		if (p.denied && p.denyDate) {
			alerts.push({ id: `denied:${key}`, at: p.denyDate, audience: governance, message: () => PositionDeniedMessage(p) });
		}
		// a proposal is only news while it can still be vetoed
		if (p.start > now && !p.denied) {
			alerts.push({ id: `proposal:${key}`, at: p.created, audience: governance, message: () => PositionProposalMessage(p) });
		}

		if (p.closed || p.denied || BigInt(p.collateralBalance) === 0n) return alerts;

		const owner = p.owner;
		for (const days of [7, 1]) {
			if (p.expiration <= now) break;
			alerts.push({
				id: `expiring${days}:${key}:${p.expiration}`,
				at: p.expiration - days * DAY,
				audience: { to: 'position', owner },
				message: () => PositionExpiringSoonMessage(p),
			});
		}
		alerts.push({
			id: `expired:${key}:${p.expiration}`,
			at: p.expiration,
			audience: { to: 'both', owner },
			message: () => PositionExpiredMessage(p),
		});

		return alerts;
	});
}

export function mintingAlerts(updates: MintingUpdateQuery[], open: PositionQuery[], prices: PriceQueryObjectArray): TelegramAlert[] {
	const positions = new Map(open.map((p) => [positionKey(p), p]));

	return updates.flatMap((m) => {
		const position = positions.get(positionKey(m));
		if (!position || BigInt(m.mintedAdjusted) <= 0n) return [];
		return [
			{
				id: `minting:${positionKey(m)}:${m.count}`,
				at: m.created,
				audience: { to: 'position' as const, owner: position.owner },
				message: () => MintingUpdateMessage(m, prices),
			},
		];
	});
}

export function challengeAlerts(challenges: ChallengeQuery[], bids: BidQuery[], positions: PositionQuery[]): TelegramAlert[] {
	const byPosition = new Map(positions.map((p) => [positionKey(p), p]));
	const byChallenge = new Map(challenges.map((c) => [`${positionKey(c)}:${c.number}`, c]));

	const started = challenges.flatMap((c) => {
		const p = byPosition.get(positionKey(c));
		if (!p) return [];
		return [
			{
				id: `challenge:${c.chainId}:${c.version}:${c.number}`,
				at: c.created,
				audience: { to: 'both' as const, owner: p.owner },
				message: () => ChallengeStartedMessage(p, c),
			},
		];
	});

	const taken = bids.flatMap((b) => {
		const p = byPosition.get(positionKey(b));
		const c = byChallenge.get(`${positionKey(b)}:${b.number}`);
		if (!p || !c) return [];
		return [
			{
				id: `bid:${b.chainId}:${b.version}:${b.number}:${b.numberBid}`,
				at: b.created,
				audience: { to: 'both' as const, owner: p.owner },
				message: () => BidTakenMessage(p, c, b),
			},
		];
	});

	return [...started, ...taken];
}

export function ccipAlerts(proposals: ApiCCIPProposal[], chains: ApiCCIPChain[]): TelegramAlert[] {
	const events = proposals.flatMap((p) => {
		const key = `${p.chainId}:${p.hash}`;
		const list: TelegramAlert[] = [
			{ id: `ccip:${key}:${p.created}`, at: p.created, audience: governance, message: () => CCIPProposalMessage(p) },
		];
		if (p.deniedAt) {
			list.push({
				id: `ccip-denied:${key}:${p.deniedAt}`,
				at: p.deniedAt,
				audience: governance,
				message: () => CCIPProposalDeniedMessage(p),
			});
		}
		if (p.enactedAt) {
			list.push({
				id: `ccip-enacted:${key}:${p.enactedAt}`,
				at: p.enactedAt,
				audience: governance,
				message: () => CCIPProposalEnactedMessage(p),
			});
		}
		return list;
	});

	const limits = chains
		.filter((c) => c.rateLimitUpdatedAt !== null)
		.map((c) => ({
			id: `ccip-limit:${c.chainId}:${c.remoteChainSelector}:${c.rateLimitUpdatedAt}`,
			at: c.rateLimitUpdatedAt,
			audience: governance,
			message: () => CCIPRateLimitMessage(c),
		}));

	return [...events, ...limits];
}

export function equityAlerts(trades: AnalyticsEquityTrade[], fpsTotalSupply: number): TelegramAlert[] {
	return trades
		.filter((t) => t.kind === 'Invested' && formatFloat(BigInt(t.amount), 18) >= EQUITY_MIN_ZCHF)
		.map((t) => ({
			id: `invested:${t.txHash}:${t.trader}:${t.amount}`,
			at: t.created,
			audience: governance,
			message: () => EquityInvestedMessage(t, fpsTotalSupply),
		}));
}

// Deactivated: equity redemption notifications are disabled. To enable them, uncomment this and the import above,
// and in telegram.service.ts return `[...equityAlerts(...), ...equityRedeemedAlerts(...)]` from the `equity` source
// with `getEquityTrades(since)` instead of `getEquityTrades(since, 'Invested')`.
// export function equityRedeemedAlerts(trades: AnalyticsEquityTrade[], fpsTotalSupply: number): TelegramAlert[] {
// 	return trades
// 		.filter((t) => t.kind === 'Redeemed' && formatFloat(BigInt(t.amount), 18) >= EQUITY_MIN_ZCHF)
// 		.map((t) => ({
// 			id: `redeemed:${t.txHash}:${t.trader}:${t.amount}`,
// 			at: t.created,
// 			audience: governance,
// 			message: () => EquityRedeemedMessage(t, fpsTotalSupply),
// 		}));
// }
