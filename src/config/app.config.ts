import { registerAs } from '@nestjs/config';
import { SupportedChainIds, ChainId } from '@frankencoin/zchf';

// Retired chains (Avalanche 43114, Sonic 146): no longer indexed by Ponder, so they have no rows.
// The ids stay in @frankencoin/zchf (getChain() and godeye labels still resolve them), but they
// are not treated as live.
export const RETIRED_CHAIN_IDS: number[] = [43114, 146];

export default registerAs('app', () => ({
	appUrl: process.env.CONFIG_APP_URL || 'https://app.frankencoin.com',
	port: parseInt(process.env.PORT, 10) || 3000,
	databaseEnabled: process.env.DISABLE_DATABASE !== 'true',
	supportedChainIds: (SupportedChainIds as ChainId[]).filter((id) => !RETIRED_CHAIN_IDS.includes(id)),
}));
