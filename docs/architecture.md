# Architecture

The current application is a static UI shell. Address validation, API routes, provider clients, caching, and wallet scoring have not been implemented.

## Planned request flow

1. The App Router page submits an address to a route handler under `app/api/`.
2. The server validates the address and uses Bitquery to discover recent token trades and participating wallets.
3. Etherscan supplies ERC-20 transfers and transaction history for each selected wallet.
4. Provider responses are normalized into the shared models in `types/`.
5. Pure functions in `lib/heuristics/` calculate holding periods and wallet flags, returning the reasons behind each result.
6. The API caches successful results for 5–10 minutes and returns controlled errors for provider failures or rate limits.
7. UI components render results and partial-source failures without receiving provider credentials.

## Module boundaries

- `app/api/` owns input validation, orchestration, caching, and HTTP responses.
- `lib/api/` owns server-side Bitquery and Etherscan clients and response adapters.
- `lib/heuristics/` owns deterministic scoring logic without network calls.
- `types/` contains provider-independent application models.
- `components/` contains presentation components.

Provider keys belong in server-side environment variables only. Never expose them through `NEXT_PUBLIC_` variables or include them in API responses.
