# API v2

Branch `refactor/v2-architecture`, together with the indexer (`../ponder`, see its `docs/v2-architecture.md`).
The app is rebuilt separately and the new API is deployed beside the old one, so routes, types and data
structures may change freely.

## Data flow

```
indexer ──/state long poll (≤ 30 s, 304 if unchanged)──> IndexerStore ──derive()──> services ──> controllers
   └────────── GraphQL, on demand (histories) ──> IndexerClient + TtlCache ────────┘
```

- `core/indexer/indexer.store.ts` mirrors the tables listed in `indexer.datasets.ts`. A table is loaded again
  only when the indexer reports a change in one of its domains. Append-only tables only fetch new rows.
- A failed load keeps the last snapshot. A new deployment or a reorg reloads everything. Endpoints answer 503
  until their tables are loaded.
- Services hold no data of their own and have no update loop for indexer data. They compute views from the
  store: `store.derive(name, tables, compute)` caches one until an input changes. Only use fixed names, the
  cache is never evicted.
- Large histories (transfers, balances, savings activity, earnings, trades, ...) are not replicated. Query them
  through `IndexerClient.all()` / `.page()` with a `where` filter, cached with `TtlCache` (`utils/ttl-cache.ts`).
- What depends on the clock (expired, cooldown, challenge phase) is computed when requested.
- RPC is only for what the indexer does not have, read on request through a `TtlCache` with `staleOnError`,
  never on a fixed loop.
- External sources (market prices, CoinGecko) keep their own schedule, independent of the indexer.
- Row types are generated: `yarn indexer:types <indexer url>`.

## Response conventions

- A list is a JSON array. No `num`/`list`/`map` wrappers and no second endpoint that only regroups the same
  rows; offer a query filter instead (`?chainId=`, `?owner=`, ...).
- Unbounded histories are paginated: `?limit=&after=` returning `{ items, next }` (`next`: cursor or null).
- V1 and V2 are one list with a `version` field.
- Addresses are lowercase. Amounts (BigInt) are decimal strings. Timestamps are numbers in seconds.
  Every item of a chain has `chainId`.
- Unknown resource: 404. Invalid parameter: 400. Data not loaded: 503.
- The CoinMarketCap endpoints (`ecosystem/coinmarketcap/*`, `fcs/coinmarketcap/*`) keep their routes and
  responses, outside services read them.

## Indexer facts the API has to respect

- `CommonEcosystem` has one row per chain and key: a protocol total is the sum over chains. Running counters
  (`count`) are per chain.
- Positions: names, symbols and decimals come from `tokens`. `limitForPosition = collateralBalance * price / 1e18`,
  `availableForPosition = limitForPosition - minted`. `annualInterestPPM` of a V2 position is the current base
  rate plus `riskPremiumPPM`.
- Indexers from before the fix of closed positions keep stale `availableForClones`, `availableForMinting` and
  `limitForClones` on closed and denied positions (and `closed` can lag for denied ones). The API reports their
  availability as `0` itself, so it works with both.
- Avalanche and Sonic are retired and frozen at their last indexed block.

## Telegram

- Alerts are identified by what they are about (`bid:1:2:3:1`, `expiring7:<chain>:<position>:<expiration>`, ...) and
  the time they became due. `AlertLedger` (`integrations/telegram/alert.ledger.ts`) sends each one once, within
  24 hours of becoming due, and never what happened before the first run. The ledger and the price alert cooldowns
  are stored in the table `telegram_state` of the notifications database, so restarts, re-indexing and chains that catch
  up late neither repeat nor lose alerts.
- Alerts are checked after every indexer change and once a minute (expiry, price alerts).
- Without `TELEGRAM_BOT_TOKEN` or `NOTIFICATIONS_DATABASE_URL` the bot is off and the rest of the API runs. A deployment next to the old API needs
  its own bot token.

## Checks

- `scripts/check-indexer-store.ts` loads every replicated table once and prints the row counts.
- `GET /status` shows the indexer in use, the last check and rows, age and last error per table.
- `yarn indexer:types <url>` regenerates the row types after an indexer schema change.
