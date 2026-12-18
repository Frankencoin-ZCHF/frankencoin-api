import { AnalyticsEquityTrade } from 'modules/analytics/analytics.types';
import { formatCurrency } from 'utils/format';
import { AppUrl, ExplorerTxUrl } from 'utils/func-helper';
import { formatUnits } from 'viem';

export function EquityRedeemedMessage(trade: AnalyticsEquityTrade, fpsTotalSupply: number): string {
	const cap = Number(formatUnits(BigInt(trade.price), 18)) * fpsTotalSupply;

	return `💸 *Equity Redeemed*

*Amount: ${formatCurrency(formatUnits(BigInt(trade.amount), 18))} ZCHF*

FPS Price: *${formatCurrency(formatUnits(BigInt(trade.price), 18))} ZCHF*
Market Cap: *${formatCurrency(cap)} ZCHF*

[🏦 Equity](${AppUrl('/equity')}) · [🔍 Explorer](${ExplorerTxUrl(trade.txHash)})`;
}
