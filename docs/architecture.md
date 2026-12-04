# YUNI Architecture

YUNI is a Next.js App Router application for reviewing recent token buyers and explaining wallet-history scores. The server retrieves public data from Bitquery and Etherscan, normalizes it into `WalletSwapEvent` records, applies a pure FIFO heuristic, and returns the result to the client. Provider secrets remain server-side.

## Data flow

```mermaid
flowchart TD
    Browser[Browser: Dashboard] -->|POST /api/analyze| API[Route handler: validation, chain, window, cursor]
    API --> ResponseCache[(Upstash Redis: SWR response cache)]
    ResponseCache -->|HIT| Return[JSON + X-Cache]
    ResponseCache -->|STALE: return immediately| Return
    ResponseCache -->|MISS or background refresh| Orchestrator[Analysis orchestration]

    Orchestrator -->|type=token| Discovery[Bitquery: DEXTrades, token buys]
    Discovery --> Candidates[Deduplicate buyers and select page of up to 20]
    Candidates --> WalletPool[Up to 5 wallet analyses concurrently]
    Orchestrator -->|type=wallet| Swaps[Bitquery: wallet DEXTrades for 90 days]
    WalletPool --> Swaps
    Swaps -->|events found| Normalize[Normalize buy/sell events]
    Swaps -->|no events| Fallback[Etherscan V2: tokentx]
    Fallback --> Normalize
    Normalize --> FIFO[FIFO buy → sell pairs, holding time, and P&L]
    FIFO --> Score[green/yellow/red/unknown rules]
    Score --> Store[(Upstash Redis: provider cache)]
    Store --> Return
    Return --> Browser

    Health[GET /api/health] -->|parallel requests, 3-second timeout| BitqueryHealth[Bitquery __typename]
    Health -->|parallel requests, 3-second timeout| EtherscanHealth[Etherscan balance]
    BitqueryHealth --> HealthJSON[ok or degraded]
    EtherscanHealth --> HealthJSON

    Admin[Admin routes: Bearer token] --> Invalidate[Scoped cache invalidation]
    Admin --> Coverage[Provider coverage endpoint]
    Invalidate --> Store
    Coverage --> Metrics[(Redis coverage hash)]
    Store --> Metrics
```

## Modules and responsibilities

| Path                                               | Responsibility                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `app/analyze/page.tsx`, `components/dashboard.tsx` | UI and starting an analysis from the form or share-link query parameters.                                                             |
| `app/api/analyze/route.ts`                         | Address, type, chain, window, and cursor validation; orchestration; response caching; HTTP responses; `X-Cache` header; request logs. |
| `app/api/health/route.ts`                          | Independent availability checks for Bitquery and Etherscan. Does not require Redis.                                                   |
| `app/api/admin/cache/invalidate/route.ts`          | Protected, scoped cache invalidation for analysis responses, provider caches/metrics, or all YUNI cache keys.                         |
| `app/api/admin/providers/coverage/route.ts`        | Protected read-only endpoint for aggregated provider outcome and row-count metrics.                                                   |
| `lib/bitquery.ts`                                  | Token buyer discovery and wallet/token history query client.                                                                          |
| `lib/bitquery-swaps.ts`                            | Retrieves and normalizes `DEXTrades` into wallet events.                                                                              |
| `lib/etherscan.ts`                                 | Etherscan V2 `tokentx` and `txlist`, response parsing, and the shared request limiter.                                                |
| `lib/heuristics.ts`                                | Pure FIFO buy/sell matching and flag assignment. Makes no network requests.                                                           |
| `lib/cache.ts`                                     | Upstash Redis, strict TTL, stale-while-revalidate, provider coverage counters, and allowlisted SCAN/DEL invalidation.                 |
| `lib/admin-auth.ts`                                | Constant-time Bearer token verification for administrative endpoints.                                                                 |
| `lib/heuristic-evaluation.ts`                      | Confusion-matrix evaluation helper for labeled wallet-history cases.                                                                  |
| `lib/api/http.ts`                                  | Shared fetch helper with timeout, HTTP/JSON validation, and typed `ApiError` errors.                                                  |
| `lib/logger.ts`, `lib/observability.ts`            | Pino JSON logs and shared logging for provider clients and cache status.                                                              |
| `lib/chains.ts`                                    | Supported-chain allowlist and provider-specific network identifiers.                                                                  |
| `types/`                                           | Provider response types and domain event/trade models.                                                                                |

## Data providers and their roles

### Bitquery: discovery and DEX events

Buyer discovery uses Bitquery GraphQL `EVM { DEXTrades }`. The query filters by the token address on the `Trade.Buy` side, block time, and network. This is suitable for discovery because it returns indexed DEX trades and both sides of a trade, rather than arbitrary incoming ERC-20 transfers. The transaction initiator address is used to build the buyer list. [3]

Wallet history uses the same `DEXTrades` cube filtered by `Transaction.From` and the previous 90 days. Results include both swap sides, timestamp, hash, DEX, amounts, and available USD prices. These fields are used to create `buy`/`sell` events and calculate P&L. Bitquery is used for trading activity because its trade index exposes swaps directly.

There are limitations: indexing and protocol coverage vary; buyer discovery reads 500-row offset pages, deduplicates wallet addresses, and scans no more than 10,000 raw trade rows in one API page request. The wallet query fetches at most 1,000 DEX trades. Filtering on `Transaction.From` may miss a wallet if the provider attributes a trade to another address, such as a router. Therefore, an empty result does not prove that no trading occurred.

### Etherscan V2: transfer fallback and ordinary transactions

The primary analysis path first requests Bitquery swaps for the previous 90 days. If Bitquery returns an empty swap list, `app/api/analyze/route.ts` uses `getTokenTransfers()` (`tokentx`) and explicitly marks the result as `transfer-fallback`. In this mode, transfer direction is used only as a proxy: an incoming transfer is treated as a `buy`, and an outgoing transfer as a `sell`. These are not verified trades.

`getTxList()` (`txlist`) is available in `lib/etherscan.ts` for ordinary transactions, but it is not currently used to calculate flags. Etherscan is an additional source of ERC-20 history and a fallback for wallets with no Bitquery swaps found, not the primary DEX discovery API.

## Supported chains

Chains are defined in `lib/chains.ts`:

| Internal key | Bitquery network | Etherscan V2 `chainid` |
| ------------ | ---------------- | ---------------------: |
| `ethereum`   | `eth`            |                      1 |
| `base`       | `base`           |                   8453 |
| `arbitrum`   | `arbitrum`       |                  42161 |
| `bsc`        | `bsc`            |                     56 |

The API defaults to `ethereum`. The `chain` value is part of cache keys so responses from different networks cannot be mixed.

## Caching

YUNI uses Upstash Redis through `@upstash/redis`; it does not keep a per-process fallback cache for data. The server requires `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

1. **Completed `/api/analyze` response cache:** The key includes analysis type, chain, token/wallet address, and, for token analysis, the window and cursor offset. A response is fresh for 5 minutes. It may then be returned as `STALE` for up to 5 more minutes while Next.js `after()` starts a refresh after the response is sent. After the grace period, the request waits for a new value. Successful responses include `X-Cache: HIT`, `MISS`, or `STALE`.
2. **Provider-client cache:** Bitquery discovery, swap history, and Etherscan responses use separate cache keys with a 5-minute TTL. The chain and request parameters are included in each key. `withCacheResult` also reports `HIT`, `MISS`, or `COALESCED` in logs.
3. **Single-flight scope:** In-flight maps and the background refresh queue are local to one Node.js process; Redis values are shared between instances. Parallel cold/stale requests reaching different instances can therefore independently call an upstream provider. No distributed lock is used.

Provider coverage counters are stored in a Redis hash and incremented only after a provider-cache miss completes or fails. The dimensions are provider, operation, chain, and outcome (`success`, `empty`, or `error`); both request and returned-row counts are recorded. Metric writes are fire-and-forget and best-effort, so a metrics outage does not fail analysis. Provider cache hits are not new observations. `GET /api/admin/providers/coverage` requires a Bearer token configured with `YUNI_ADMIN_TOKEN` and returns the aggregate hash without caching the response.

`POST /api/admin/cache/invalidate` requires the same token and accepts only `analysis`, `providers`, or `all`. The `analysis` scope scans `swr:analyze:*`; `providers` scans the exact YUNI `bitquery:*`, `etherscan:*`, and coverage-hash keys; `all` combines both scopes. User-supplied Redis patterns are never accepted. Both admin routes return `503` if the token is not configured and `401` for missing or invalid credentials.

Redis errors are not hidden by falling back to an instance-local cache; the request returns a controlled error. This avoids serving divergent values that would not be shared between application replicas.

## Limits, timeouts, and retries

- Buyer discovery uses Bitquery **500-row offset pages**, cross-page deduplication, and a **10,000 raw-row** scan ceiling per API request. If the ceiling is hit before enough unique wallets are found, `discoveryCapped` and `scannedTradeRows` are returned and surfaced in the UI. Offset requests are ordered by block time, transaction index, and trade index. This is deterministic ordering, not a snapshot: newly indexed rows can shift offsets between requests (see [Bitquery pagination behavior](#bitquery-pagination-behavior)).
- The UI/API returns up to **20** wallets per page, accepts offsets `0`, `20`, and `40`, and stops analysis after **60** wallets.
- No more than **5** wallets are analyzed concurrently on one page.
- All Etherscan `tokentx` and `txlist` requests share one FIFO limiter: at most **5 concurrent Etherscan HTTP requests per Node.js process**. Additional requests wait in the queue.
- The Bitquery wallet-swaps query looks back **90 days** and is limited to **1,000** trade rows.
- `fetchJson()` aborts provider requests after **10 seconds** by default. `/api/health` uses a separate **3-second** timeout for each provider probe.
- On an Etherscan rate limit, the fallback route retries `tokentx` at most **2 times after the initial attempt**, with delays of 300 ms and 600 ms. Other errors are not retried automatically; Bitquery errors do not silently trigger the fallback.

## Errors and observability

`POST /api/analyze` returns `400` for invalid input, `429` for provider rate limits, `504` for timeouts, `502` for upstream errors, and `500` for configuration or unexpected errors. API keys are never sent to the client. The Etherscan transfer fallback is selected only after a successful Bitquery response with no swap events, not for every Bitquery error.

`GET /api/health` runs a minimal GraphQL `__typename` query and a lightweight Etherscan balance lookup in parallel. Provider statuses are `up`/`down`, and the overall status is `ok`/`degraded`. The response uses `Cache-Control: no-store`; Redis status is not included in this check.

Pino writes structured JSON events to stdout. API routes and provider clients include `endpoint`, `address`, `chain`, `duration_ms`, and `cache_status`; errors include a normalized `error` object. The log level is configurable with `LOG_LEVEL`.

The labeled evaluation fixture at `docs/samples/heuristic-evaluation.json` is synthetic and checks expected outputs for 13 rule-conformance cases. `lib/heuristic-evaluation.ts` reports a confusion matrix, but the dataset does not establish predictive accuracy on real wallets. Watchlist summaries aggregate the recent completed-trade count for checked wallet entries and buyer-flag counts for checked token entries separately; neither is a balance-weighted portfolio metric or return estimate.

## Project tree

```text
app/
  api/
    analyze/route.ts     # Main orchestration
    health/route.ts      # Upstream health probes
    admin/
      cache/invalidate/route.ts # Protected scoped invalidation
      providers/coverage/route.ts # Protected aggregated metrics
  analyze/               # Share route and Error Boundary
components/               # Dashboard, UI, and error fallback
lib/
  api/http.ts            # Shared HTTP helper and errors
  bitquery.ts            # Discovery and wallet/token query
  bitquery-swaps.ts      # DEX swap client
  etherscan.ts           # Etherscan V2 client and limiter
  heuristics.ts          # FIFO/P&L/flags
  cache.ts               # Redis TTL and SWR
  chains.ts              # Chains and provider identifiers
  concurrency.ts         # FIFO limiter and bounded map
  logger.ts              # Pino
  observability.ts       # Provider-client/cache logs
  admin-auth.ts          # Bearer token validation
  heuristic-evaluation.ts # Labeled-history confusion matrix
types/                    # Models and API payloads
docs/                     # Architecture, heuristic, and samples
```

## Bitquery pagination behavior

Buyer discovery requests Bitquery pages of up to 500 raw DEX trade rows using the GraphQL v2 `limit: { count, offset }` arguments. Pages use 0-based offsets and an explicit descending order by block time, transaction index, and trade index. The application deduplicates transaction initiators across pages and scans only until it has enough unique wallets for the requested UI page, or reaches a safety ceiling of 10,000 raw trade rows. The API reports when that ceiling prevents discovery from reaching the requested unique-wallet count.

Offset pagination is not a snapshot. Bitquery documents that offsets can shift if rows are added or results otherwise change between page requests, and recommends a strong deterministic sort. A newly indexed trade inside the selected time window can still move later rows between page requests; cross-page address deduplication prevents duplicate wallets, but cannot guarantee a complete immutable snapshot. [1] [2]

## References

[1]: https://docs.bitquery.io/docs/graphql/limits/ "Bitquery GraphQL Query Limits"
[2]: https://docs.bitquery.io/docs/graphql/sorting/ "Sorting Results in Bitquery GraphQL"
[3]: https://docs.bitquery.io/docs/blockchain/Ethereum/dextrades/token-trades-apis/ "Bitquery Ethereum DEXTrades Token APIs"
