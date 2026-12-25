## Frankencoin API

### Setup

```bash
yarn install
cp .env.example .env   # fill in values
```

### Development

```bash
yarn infra:up   # start local docker stack
yarn dev        # install deps + watch mode
```

### NPM package

```bash
# bump version in package.json first
npm login
yarn npm:build
yarn npm:publish
```

### Database

The API uses two databases and creates their tables at the start:

- `CACHE_DATABASE_URL`: prices and their history. An empty one is filled again within minutes.
- `NOTIFICATIONS_DATABASE_URL`: Telegram subscriptions and what was already sent. This data exists nowhere else, back it up.
  Only one API may use it with a running bot, and only with the bot token the subscriptions were made with: chats that do not
  know the bot are removed.

### DB backup / restore

```bash
# dump the notifications database to prisma/backup/
DATABASE_URL=$NOTIFICATIONS_DATABASE_URL yarn db:backup

# restore a dump from prisma/backup/
DATABASE_URL=$NOTIFICATIONS_DATABASE_URL yarn db:restore backup_2026-06-24_12-00-00.dump
```

### Environment variables

```
PORT=3030

CONFIG_APP_URL=https://app.frankencoin.com
CONFIG_INDEXER_URL=https://ponder2026.frankencoin.com
# CONFIG_BACKUP_INDEXER_URL=https://<second indexer>

# Databases, both optional. The tables are created at the start.
# Prices and their history. Can be emptied at any time, the API fills it again. Without it they are held in memory only.
CACHE_DATABASE_URL=postgresql://user:password@localhost:5432/cache
# Telegram subscriptions, needs backups. Without it the Telegram bot is off.
NOTIFICATIONS_DATABASE_URL=postgresql://user:password@localhost:5432/notifications
# true: use none of them
DISABLE_DATABASE=false

ALCHEMY_RPC_KEY=...
COINGECKO_API_KEY=CG-...
TELEGRAM_BOT_NAME=...
TELEGRAM_BOT_TOKEN=...
THE_GRAPH_KEY=...
```

MIT licensed.

## GodEye

Backend for the GodEye fund-flow map of the protocol. The interactive UI lives in the frontend; the API only serves the JSON endpoints below.

- Mirrors the complete ERC20 transfer history (`ERC20Balance` in the indexer) of every tracked token into a compact in-memory ledger, synced incrementally every minute. First start takes about a minute for ZCHF mainnet (~145k transfers).
- Mints and burns that go through a position are routed `0x0 -> position -> owner` (joined on the MintingUpdate tx hash), so loans are traceable end to end.
- JSON endpoints (see Swagger, "GodEye Controller"): `/godeye/tokens`, `/godeye/graph`, `/godeye/holders`, `/godeye/timeline`, `/godeye/address/:address`, `/godeye/address/:address/journey`, `/godeye/search`, `/godeye/addressbook`.
- Address book: `/godeye/addressbook[?chainId=]` returns the curated `{ chainId, address, label, kind }` entries from `src/modules/godeye/godeye.addressbook.json`. They take precedence over the protocol address book and the live positions/minters, so known contracts (pools, routers, bridges, bots, ...) leave the generic wallet category. Add entries by editing that file (kinds: wallet, position, minter, savings, equity, bridge, dex, exchange, contract).
