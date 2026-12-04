# YUNI

YUNI is an on-chain analytics dashboard for reviewing recent token buyers and wallet trading behavior. It helps users quickly identify wallets with short holding periods by pairing verified, indexed DEX swap events for the same token, while clearly labeling an ERC-20 transfer fallback when no DEX swaps are returned; its flags are explainable heuristics, not proof of intent or a prediction of future performance.

## Documentation

- [Architecture](docs/architecture.md): data flow, providers, caching, retries, and limits.
- [Heuristic rules](docs/HEURISTICS.md): scoring thresholds, examples, false positives, and test coverage.
- [Contributing](CONTRIBUTING.md): local setup, checks, adding networks, and adding data sources.

## Screenshots

The images below are placeholders. Replace them with screenshots captured from the running app.

![YUNI dashboard screenshot placeholder](docs/screenshots/dashboard-placeholder.png)

![YUNI analysis results screenshot placeholder](docs/screenshots/results-placeholder.png)

## Wallet flags

For a DEX swap, YUNI records the token sold as a `sell` event and the token received as a `buy` event. For each token, events are ordered by timestamp and sells close buy quantities FIFO. Each completed match reports P&L using `PriceInUSD` when both legs have a usable USD price, as described in the [Bitquery EVM schema](https://docs.bitquery.io/docs/cubes/EVM/). Otherwise, YUNI compares quote-token received per target token only when the buy and sell use the same quote asset. If neither calculation is possible, P&L is marked unavailable rather than estimated from incomparable amounts.

The heuristic applies wallet-level flags conservatively: any completed match held under 3 hours is red; a match held under 24 hours with a loss below -20% is also red. Green requires every returned completed match to have been held over 3 days and have positive P&L. Other wallets with completed matches are yellow. No completed match produces unknown.

Experience is the count of completed matches sold in the last 90 days. Fewer than five adds a separate `Low activity` indicator; it does not suppress an otherwise applicable risk flag. Reasons include both holding duration and P&L, for example: `Quick-risk trade: sold after 2h 15m, -35% USD.` Open positions are not counted as completed trades.

## Stack and architecture

- **Application:** Next.js App Router, React, TypeScript
- **UI:** Tailwind CSS and shadcn-style UI components
- **Charts:** Recharts
- **DEX discovery and wallet swaps:** Bitquery GraphQL `EVM(network: eth) { DEXTrades }`
- **Fallback history:** Etherscan V2 ERC-20 transfer endpoint (`tokentx`), used only when Bitquery returns no wallet swaps in the configured lookback
- **Caching:** Upstash Redis via `@upstash/redis`; API responses are fresh for 5 minutes, then may be served stale for up to 5 more minutes while Next.js revalidates in the background
- **Supported chains:** Ethereum (`eth`, Etherscan chain ID 1), Base (`base`, 8453), Arbitrum (`arbitrum`, 42161), and BNB Smart Chain (`bsc`, 56)

Wallet-swap query used by `lib/bitquery-swaps.ts` (shown for Ethereum; the client substitutes the allowlisted Bitquery network for the selected chain, and the API calculates `$since` from `days`):

```graphql
query WalletDexSwaps($wallet: String!, $since: DateTime!) {
  EVM(network: eth) {
    DEXTrades(
      limit: { count: 1000 }
      orderBy: { descending: Block_Time }
      where: {
        Block: { Time: { since: $since } }
        Transaction: { From: { is: $wallet } }
      }
    ) {
      Block {
        Time
        Number
      }
      Transaction {
        Hash
        From
      }
      Trade {
        Buy {
          Amount
          PriceInUSD
          Currency {
            Symbol
            SmartContract
          }
        }
        Sell {
          Amount
          PriceInUSD
          Currency {
            Symbol
            SmartContract
          }
        }
        Dex {
          ProtocolName
          ProtocolFamily
        }
      }
    }
  }
}
```

```mermaid
flowchart LR
    U[User] --> UI[Next.js dashboard]
    UI --> API[POST /api/analyze\nvalidate chain, window + cursor]
    API <--> RC[(Upstash Redis\nshared 5m cache)]
    API -->|token: buyers in selected 1h/6h/24h/7d window| BQ[Bitquery discovery]
    BQ -->|cached candidate list; 20 per cursor page, 60 max| SW[Bitquery DEXTrades\nlast 90 days per wallet]
    API -->|wallet: last 90 days| SW
    SW -->|one sell leg + one buy leg per token swap| N[Normalize swap events]
    SW -->|no events returned| ES[Etherscan tokentx fallback]
    ES --> N
    N --> H[FIFO buy-to-next-sell heuristic]
    H --> R[Analysis response + source label]
    R --> UI
```

The API validates the wallet/token address, request type, optional chain, discovery window, and cursor before making provider calls. Omitting `chain` selects `ethereum`; token analysis defaults to the `24h` window. Available windows are `1h` (1 hour), `6h` (6 hours), `24h` (24 hours), and `7d` (168 hours). The selected duration is converted to an ISO-8601 `$since` boundary for Bitquery's `Block.Time` filter. Bitquery's deduplicated buyer list is cached by chain, token, and window; the API returns pages of up to 20 wallets using numeric offset cursors (`20`, then `40`). Each page analyzes up to five wallets at a time, with a shared per-process FIFO limiter that never allows more than five simultaneous Etherscan requests. A hard cap of 60 wallets per token analysis prevents further page requests, and the UI warns when that cap is reached. Analysis response cache keys also include window and cursor so pages and time ranges cannot collide. Wallet history queries Bitquery for the previous 90 days so YUNI can score closed trades and count recent experience. Swap results include token amounts, `PriceInUSD`, quote-asset details, and are returned with per-match P&L, activity count, and a history source label. If Bitquery returns no swaps, the API obtains ERC-20 transfers from Etherscan and uses transfer direction as a clearly labeled fallback; that fallback may not have enough price data to calculate P&L. Provider errors do not silently trigger fallback. Etherscan rate-limit errors are retried up to two times. Provider calls have a 10-second timeout. Redis stores cached values with expiry and is shared across application instances.

`POST /api/analyze` includes `X-Cache: HIT`, `MISS`, or `STALE` on successful responses. A fresh response is served as `HIT`; a cache miss runs analysis and stores the result; an expired response within the additional five-minute stale grace period is returned immediately as `STALE` while Next.js `after()` refreshes it. Stale data is not served after that grace period.

## Observability

`GET /api/health` checks Bitquery and Etherscan concurrently and returns `{"status":"ok"|"degraded","providers":{"bitquery":"up"|"down","etherscan":"up"|"down"}}`. It runs a minimal Bitquery GraphQL `__typename` query and an Etherscan balance lookup for the zero address; each probe has a 3-second timeout. The endpoint uses `Cache-Control: no-store` and does not require Redis. Missing provider credentials or a timeout marks that provider `down`; it does not make the health route throw.

API routes and provider clients emit Pino structured JSON logs to stdout. Events include `endpoint`, `address`, `chain`, `duration_ms`, and `cache_status`; failures include a sanitized `error` object. `/api/analyze` uses `HIT`, `MISS`, `STALE`, or `BYPASS`; provider-client logs also use `COALESCED` for a request sharing an in-flight cache fill and `ERROR` when Redis could not be queried. Set optional `LOG_LEVEL` to a Pino level such as `info`, `warn`, or `error` to control verbosity.

### Protected administration endpoints

Set the server-only `YUNI_ADMIN_TOKEN` to enable administrative operations. Requests must include `Authorization: Bearer <token>`. `GET /api/admin/providers/coverage` returns aggregated counts grouped by provider, operation, chain, and success/empty/error outcome, including request and returned-row counts. Metrics are incremented on provider-cache misses; cache hits do not make another upstream request and are not counted as new provider coverage observations. Metric writes are best-effort and do not delay or fail the analysis response.

`POST /api/admin/cache/invalidate` accepts only `{"scope":"analysis"}`, `{"scope":"providers"}`, or `{"scope":"all"}`. The analysis scope clears cached `/api/analyze` responses; providers clears provider result caches and coverage counters; all clears both. Invalidation uses allowlisted YUNI key patterns, not caller-supplied Redis patterns. Both endpoints return `503` when `YUNI_ADMIN_TOKEN` is not configured, `401` for an invalid/missing token, and `Cache-Control: no-store` responses.

```http
GET /api/admin/providers/coverage
Authorization: Bearer <YUNI_ADMIN_TOKEN>

POST /api/admin/cache/invalidate
Authorization: Bearer <YUNI_ADMIN_TOKEN>
Content-Type: application/json

{"scope":"analysis"}
```

## Export and sharing

Analysis results can be downloaded as CSV or JSON. CSV contains `address`, `flag`, `reason`, average completed-trade `holding`, average available `pnl`, and completed `txCount`; token analyses produce one row per currently loaded buyer, while wallet analyses produce one row. JSON exports the current result, including any buyer pages loaded in the dashboard. **Copy link** creates an `/analyze` URL with `address`, `type`, and `chain` parameters, plus the selected token `window`. Opening that URL starts the analysis automatically. The route generates Open Graph and Twitter metadata; its description includes the red/yellow/green wallet counts so supported link previews can show a useful summary.

## Watchlist

The `/watchlist` page stores saved wallet and token entries in browser `localStorage`; each entry includes its type, address, chain, date added, last known flag, and last-check time. Opening the page checks saved entries through `POST /api/analyze`. **Refresh all** does the same on demand, in sequential batches with no more than 10 addresses checked concurrently. Entries show a `Changed` badge when the newly returned status differs from the stored flag. For token entries, the displayed status summarizes recent buyer flags using a conservative order: red, then yellow, green, then unrated. A watchlist activity summary totals completed swaps in the last 90 days for checked wallet entries and separately counts the flags among buyers returned for checked token entries. These are activity/signal counts only; they do not represent holdings, balances, or portfolio returns. The watchlist is local to the current browser and does not sync across devices or browsers.

## Run locally

**Requirements:** Node.js 20.9 or newer and npm.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the environment template to `.env.local`:

   ```powershell
   Copy-Item .env.example .env.local
   ```

   On macOS or Linux, use `cp .env.example .env.local`.

3. Add provider credentials to `.env.local`:

   ```dotenv
   BITQUERY_API_KEY=your_bitquery_key
   ETHERSCAN_API_KEY=your_etherscan_key
   UPSTASH_REDIS_REST_URL=https://your-database.upstash.io
   UPSTASH_REDIS_REST_TOKEN=your_upstash_rest_token
   YUNI_ADMIN_TOKEN=optional_long_random_server_secret
   ```

   Create an Upstash Redis database and use its REST URL and REST token. The app fails clearly if either cache credential is missing; it does not silently fall back to a per-process cache.

4. Start the development server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

Useful checks:

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run benchmark:analysis
```

### Controlled analysis benchmark

The repeatable route benchmark invokes the actual `POST /api/analyze` handler with 20 discovered wallets and simulated 25 ms Bitquery plus 25 ms Etherscan latency per wallet; it does not call live providers. On this Windows development machine, the original measurement fell from **1,212 ms before bounded concurrency** to **242 ms after**. Two repeat runs measured **252 ms** and **258 ms**, so observed post-change results range from 242–258 ms (about **4.7–5.0× faster**, or **78.7–80.0% lower** than baseline). This is an application-level comparison under the stated mock latency, not a production or live-network SLA; actual response time depends on provider latency, cache status, wallet swap coverage, and rate limits. Run `npm run benchmark:analysis` to repeat it.

## Limitations

- Wallet flags are heuristic signals, not investment advice, financial recommendations, or proof of a wallet's behavior.
- Token buyer windows are limited to 1 hour, 6 hours, 24 hours, or 7 days. A single page contains up to 20 analyzed wallets, and no more than 60 wallets are analyzed for one token request sequence.
- Bitquery buyer discovery uses 500-row offset pages and deduplicates wallets across pages. It scans at most 10,000 raw DEX trade rows per API page request and stops once it has enough unique wallets for that UI page (up to the 60-wallet analysis ceiling). If the safety ceiling is reached first, the API/UI marks the result as potentially incomplete. Offset pagination is not a snapshot: rows added while pages are fetched can shift later offsets despite deterministic sorting; see [Architecture](docs/architecture.md#bitquery-pagination-behavior).
- DEX coverage and indexing vary by protocol and chain; supported chain choices are Ethereum, Base, Arbitrum, and BNB Smart Chain, and swaps may be missed, especially when wallet attribution differs from the transaction sender.
- The wallet query is capped at 1,000 returned DEX trades and examines a 90-day lookback. A truncated or incomplete provider result can affect FIFO pairing, P&L, and the experience count.
- Swaps involving native assets without a token contract are omitted from token-specific holding pairs. Some trades lack USD pricing or use different quote assets, so their P&L can be unavailable. Symbols and raw amounts are provider values and are not converted for decimals or USD value.
- Etherscan transfer fallback is not equivalent to verified trading activity: a transfer may be an airdrop, bridge movement, or wallet transfer rather than a buy or sale.
- Data comes from public third-party APIs and may be delayed, incomplete, rate-limited, or temporarily unavailable. A provider error is reported rather than silently switching data sources.
- Fresh analysis responses expire after 5 minutes; an expired response may be served stale for up to 5 additional minutes while it revalidates. Set both Upstash credentials in the server environment. Provider-client entries continue to use their regular 5-minute TTL.
- The watchlist is stored in browser `localStorage`; clearing site data removes it, and entries are not shared between browsers or devices.

## Roadmap

All roadmap items in this project are implemented:

1. **Complete — Bitquery-side buyer discovery pagination:** Discovery requests 500-row offset pages, deduplicates buyer addresses across pages, supports the 60-wallet analysis ceiling, and reports when its 10,000-row scan safety cap makes discovery potentially incomplete. The deterministic sort and mutable-result limitation are documented.
2. **Complete — Protected cache administration and provider coverage:** Bearer-token-protected cache invalidation and provider coverage endpoints are available when `YUNI_ADMIN_TOKEN` is configured. Metrics are grouped by provider, operation, chain, and outcome.
3. **Complete — Heuristic rule evaluation and activity summary:** A labeled synthetic fixture has a passing confusion-matrix evaluation for the explicit rules, with a clear warning that synthetic rule conformance is not real-world predictive accuracy. Watchlist summaries separately report checked-wallet trade counts and checked-token buyer flags, without inventing portfolio value or return.
