import { BidQuery, ChallengeQuery } from 'modules/challenges/challenges.types';
import { PositionQuery } from 'modules/positions/positions.types';
import { escapeMd, formatCurrency, shortenString } from 'utils/format';
import { AppUrl, ExplorerAddressUrl } from 'utils/func-helper';
import { formatUnits } from 'viem';

export function BidTakenMessage(position: PositionQuery, challenge: ChallengeQuery, bid: BidQuery): string {
	const sym = escapeMd(position.collateralSymbol);
	const name = escapeMd(position.collateralName);

	return `💸 *Bid Taken*

🏦 Position: \`${shortenString(bid.position)}\` (v${position.version})
👤 Bidder: \`${shortenString(bid.bidder)}\`
📋 Challenge: #${bid.number} · Bid: #${bid.numberBid}
🏷 Type: *${bid.bidType}*

💎 Collateral: *${name} (${sym})*
   Challenge Size: *${formatCurrency(formatUnits(BigInt(bid.challengeSize), position.collateralDecimals))} ${sym}*
   Bid Filled: *${formatCurrency(formatUnits(BigInt(bid.filledSize), position.collateralDecimals))} ${sym}*
   Bid Amount: *${formatCurrency(formatUnits(BigInt(bid.bid), 18))} ZCHF*
   Bid Price: *${formatCurrency(formatUnits(BigInt(bid.price), 36 - position.collateralDecimals))} ZCHF/${sym}*

[💸 Buy in Auction](${AppUrl(`/monitoring/${bid.position}/auction/${bid.number}`)}) · [📋 Position](${AppUrl(`/monitoring/${bid.position}`)})
[🔍 Bidder](${ExplorerAddressUrl(bid.bidder)}) · [🔍 Position](${ExplorerAddressUrl(bid.position)})`;
}
