# Contributing to YUNI

Thanks for your interest in YUNI. Keep the boundaries simple and testable: API routes orchestrate requests, provider clients communicate with upstream services, domain logic remains pure and tested, and provider secrets never reach the UI.

## Local setup

### Requirements

- Node.js **20.9+** and npm.
- A Bitquery key for discovery and DEX swaps.
- An Etherscan API key for the ERC-20 transfer fallback.
- An Upstash Redis REST URL and token for the shared cache.

### Install

From the repository root:

```powershell
npm install
Copy-Item .env.example .env.local
```

Fill in `.env.local`:

```dotenv
BITQUERY_API_KEY=your_bitquery_key
ETHERSCAN_API_KEY=your_etherscan_key
UPSTASH_REDIS_REST_URL=https://your-database.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_rest_token
LOG_LEVEL=info
YUNI_ADMIN_TOKEN=optional_long_random_server_secret
```

`YUNI_ADMIN_TOKEN` is optional for normal analysis; set it to a long random value to enable protected admin endpoints. Do not add real keys or tokens to Git, the README, test fixtures, or `NEXT_PUBLIC_` variables. `.env.local` is for the local server only.

Start the application:

```powershell
npm run dev
```

Open `http://localhost:3000`. You can check upstream providers separately:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
```

Without keys, or if a provider is unavailable, the health check returns `degraded` and reports each provider's status. Redis is also required for a full analysis.

## Checks before submitting a change

```powershell
npm test
npm run typecheck
npm run lint
npm run format:check
npm run build
```

`npm run benchmark:analysis` runs a controlled local benchmark of `/api/analyze` with mocked provider latency. It does not call live APIs and must not be presented as a production SLA.

When changing the heuristic, add boundary tests in `lib/heuristics.test.ts` and keep the synthetic labeled rule-conformance fixture in `docs/samples/heuristic-evaluation.json` synchronized. Do not describe that fixture as real-world predictive accuracy. For response parsing, use fixtures from `docs/samples/`; test API and cache behavior with the relevant tests in `lib/api/` and `lib/cache.test.ts`.

## How to add a chain

Supported chains are an allowlist in `lib/chains.ts`; the internal key is `ChainId`.

1. Confirm that Bitquery supports the required EVM network name and that Etherscan V2 supports the network and `chainid` for `tokentx`/`txlist`.
2. Add an entry to `SUPPORTED_CHAINS`, for example:

   ```ts
   newchain: {
     label: "New Chain",
     chainId: 12345,
     bitqueryNetwork: "newchain",
   },
   ```

   Use the providers' documented values; do not guess them. `parseChain()` uses this allowlist, and Bitquery clients insert `bitqueryNetwork` into the query.

3. Check every consumer of `SUPPORTED_CHAINS`: the chain selector and UI request, Etherscan V2 parameters, watchlist, and cache keys. The chain key must be part of every relevant cache key so data from different networks cannot mix.
4. Extend `lib/chains.test.ts` to verify that the new key is recognized and its parameters match provider values. Add or update tests for Bitquery query construction and the Etherscan URL/chain ID.
5. Update API tests, the README, `docs/architecture.md`, and coverage limitations. Confirm that the provider actually indexes the desired DEXs and API endpoints, not just that it accepts the network name.
6. Run all checks listed above.

`/api/health` currently checks general Bitquery and Etherscan availability using Ethereum probes; a successful health check does not confirm coverage on every supported chain.

## How to add a data provider

1. **Define its responsibility and model.** Decide whether the provider supplies discovery, DEX swaps, transfer fallback, or an additional metric. Do not mix provider schemas with the UI. Normalize results into domain types in `types/`, especially `WalletSwapEvent` when events should participate in the existing heuristic.
2. **Create a server-side client.** Put requests and parsing in `lib/<provider>.ts`. Use server-only environment variables, the shared `fetchJson()` helper from `lib/api/http.ts` for timeouts/HTTP errors, and `ApiError` for clear error classification. Never expose a provider key to client components.
3. **Make cacheable calls observable.** Use `withObservedCache()` from `lib/observability.ts`. Include every response-changing parameter in the cache key: provider, chain, address, time window, and cursor as applicable. Do not put secrets in cache keys or logs. Provider TTL is currently 5 minutes.
4. **Bound load and define retry policy.** If the source has rate limits, configure an explicit queue/concurrency limit. Retry only selected transient errors, with a bounded attempt count and delays; do not retry 4xx responses or validation errors. Document what each limit applies to.
5. **Connect the client to API orchestration.** Update `app/api/analyze/route.ts` or a dedicated API module. State the exact condition for selecting the source. Do not hide one provider's error behind an automatic fallback if the fallback has different semantics: the current Etherscan proxy is selected after a successful empty Bitquery swaps response, not after an arbitrary Bitquery error.
6. **Test parsing and behavior.** Add a safe sample response under `docs/samples/` and parser unit tests for empty responses, valid responses, malformed data, and provider errors. Also test cache/queue/API behavior for the new path. Fixtures must be synthetic or sanitized to remove secrets and personal data.
7. **Update observability and documentation.** Logs should include `endpoint`, `address`, `chain`, `duration_ms`, and `cache_status`; errors should include a normalized `error`. Update the health check if the provider should be considered critical to service health. Update the README and relevant architecture/heuristic documentation.

Provider clients that use `withObservedCache()` should supply the provider, operation name, and row-count function so cache-miss results contribute to the protected coverage aggregate. These metrics are best-effort and must not turn an otherwise successful provider request into an error. Admin cache invalidation scopes must remain allowlisted in `lib/cache.ts`; never accept a Redis key pattern from a request.

## Change and pull request guidelines

- Keep UI copy in English and do not include provider secrets in the client bundle.
- Keep the heuristic deterministic and explainable; when thresholds change, update `docs/HEURISTICS.md` and boundary tests.
- State data limitations and the source of each conclusion, especially when a transfer is used as a trade proxy.
- Before submitting, run `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm run build`.
