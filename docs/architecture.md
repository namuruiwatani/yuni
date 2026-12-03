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
```

## Modules and responsibilities

| Path                                               | Responsibility                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `app/analyze/page.tsx`, `components/dashboard.tsx` | UI and starting an analysis from the form or share-link query parameters.                                                             |
| `app/api/analyze/route.ts`                         | Address, type, chain, window, and cursor validation; orchestration; response caching; HTTP responses; `X-Cache` header; request logs. |
| `app/api/health/route.ts`                          | Independent availability checks for Bitquery and Etherscan. Does not require Redis.                                                   |
| `lib/bitquery.ts`                                  | Token buyer discovery and wallet/token history query client.                                                                          |
| `lib/bitquery-swaps.ts`                            | Retrieves and normalizes `DEXTrades` into wallet events.                                                                              |
| `lib/etherscan.ts`                                 | Etherscan V2 `tokentx` and `txlist`, response parsing, and the shared request limiter.                                                |
| `lib/heuristics.ts`                                | Pure FIFO buy/sell matching and flag assignment. Makes no network requests.                                                           |
| `lib/cache.ts`                                     | Upstash Redis, strict TTL for provider cache, and stale-while-revalidate for completed API responses.                                 |
| `lib/api/http.ts`                                  | Shared fetch helper with timeout, HTTP/JSON validation, and typed `ApiError` errors.                                                  |
| `lib/logger.ts`, `lib/observability.ts`            | Pino JSON logs and shared logging for provider clients and cache status.                                                              |
| `lib/chains.ts`                                    | Supported-chain allowlist and provider-specific network identifiers.                                                                  |
| `types/`                                           | Provider response types and domain event/trade models.                                                                                |

## Data providers and their roles

### Bitquery: discovery and DEX events

Buyer discovery uses Bitquery GraphQL `EVM { DEXTrades }`. The query filters by the token address on the `Trade.Buy` side, block time, and network. This is suitable for discovery because it returns indexed DEX trades and both sides of a trade, rather than arbitrary incoming ERC-20 transfers. The transaction initiator address is used to build the buyer list.

Wallet history uses the same `DEXTrades` cube filtered by `Transaction.From` and the previous 90 days. Results include both swap sides, timestamp, hash, DEX, amounts, and available USD prices. These fields are used to create `buy`/`sell` events and calculate P&L. Bitquery is used for trading activity because its trade index exposes swaps directly.

There are limitations: indexing and protocol coverage vary; buyer discovery fetches at most 500 trade rows before deduplication, and the wallet query fetches at most 1,000 DEX trades. Filtering on `Transaction.From` may miss a wallet if the provider attributes a trade to another address, such as a router. Therefore, an empty result does not prove that no trading occurred.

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

Redis errors are not hidden by falling back to a local cache; the request returns a controlled error. This avoids implying that cached data is shared between replicas when it is not.

## Limits, timeouts, and retries

- Discovery is limited to **500** Bitquery rows before duplicate buyer addresses are removed.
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

## Project tree

```text
app/
  api/
    analyze/route.ts     # Main orchestration
    health/route.ts      # Upstream health probes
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
types/                    # Models and API payloads
docs/                     # Architecture, heuristic, and samples
```
