# YUNI

YUNI is an on-chain analytics dashboard for reviewing recent token buyers and wallet trading behavior. It helps users quickly identify wallets with short holding periods by pairing verified, indexed DEX swap events for the same token, while clearly labeling an ERC-20 transfer fallback when no DEX swaps are returned; its flags are explainable heuristics, not proof of intent or a prediction of future performance.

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
- **Caching:** Upstash Redis via `@upstash/redis`, with a 5-minute TTL shared across application instances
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
    UI --> API[POST /api/analyze\nvalidate + selected chain]
    API <--> RC[(Upstash Redis\nshared 5m cache)]
    API -->|token: recent buyers, last 24h| BQ[Bitquery discovery]
    BQ -->|up to 20 wallets| SW[Bitquery DEXTrades\nlast 90 days per wallet]
    API -->|wallet: last 90 days| SW
    SW -->|one sell leg + one buy leg per token swap| N[Normalize swap events]
    SW -->|no events returned| ES[Etherscan tokentx fallback]
    ES --> N
    N --> H[FIFO buy-to-next-sell heuristic]
    H --> R[Analysis response + source label]
    R --> UI
```

The API validates the wallet/token address, request type, and optional chain before making provider calls. Omitting `chain` selects `ethereum`. `lib/chains.ts` is the source of truth for Bitquery network names and Etherscan V2 chain IDs. Token analysis discovers buyers from Bitquery over the previous 24 hours, then checks up to 20 wallets. Wallet history queries Bitquery for the previous 90 days so YUNI can score closed trades and count recent experience. Swap results include token amounts, `PriceInUSD`, quote-asset details, and are returned with per-match P&L, activity count, and a history source label. If Bitquery returns no swaps, the API obtains ERC-20 transfers from Etherscan and uses transfer direction as a clearly labeled fallback; that fallback may not have enough price data to calculate P&L. Provider errors do not silently trigger fallback. Etherscan rate-limit errors are retried up to two times. Provider calls have a 10-second timeout. Redis stores cached values with expiry and is shared across application instances.

## Export and sharing

Analysis results can be downloaded as CSV or JSON. CSV contains `address`, `flag`, `reason`, average completed-trade `holding`, average available `pnl`, and completed `txCount`; token analyses produce one row per buyer, while wallet analyses produce one row. JSON exports the complete API response. **Copy link** creates an `/analyze` URL with `address`, `type`, and `chain` query parameters. Opening that URL starts the analysis automatically. The route generates Open Graph and Twitter metadata; its description includes the red/yellow/green wallet counts so supported link previews can show a useful summary.

## Watchlist

The `/watchlist` page stores saved wallet and token entries in browser `localStorage`; each entry includes its type, address, chain, date added, last known flag, and last-check time. Opening the page checks saved entries through `POST /api/analyze`. **Refresh all** does the same on demand, in sequential batches with no more than 10 addresses checked concurrently. Entries show a `Changed` badge when the newly returned status differs from the stored flag. For token entries, the displayed status summarizes recent buyer flags using a conservative order: red, then yellow, green, then unrated. The watchlist is local to the current browser and does not sync across devices or browsers.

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
```

## Limitations

- Wallet flags are heuristic signals, not investment advice, financial recommendations, or proof of a wallet's behavior.
- DEX coverage and indexing vary by protocol and chain; supported chain choices are Ethereum, Base, Arbitrum, and BNB Smart Chain, and swaps may be missed, especially when wallet attribution differs from the transaction sender.
- The wallet query is capped at 1,000 returned DEX trades and examines a 90-day lookback. A truncated or incomplete provider result can affect FIFO pairing, P&L, and the experience count.
- Swaps involving native assets without a token contract are omitted from token-specific holding pairs. Some trades lack USD pricing or use different quote assets, so their P&L can be unavailable. Symbols and raw amounts are provider values and are not converted for decimals or USD value.
- Etherscan transfer fallback is not equivalent to verified trading activity: a transfer may be an airdrop, bridge movement, or wallet transfer rather than a buy or sale.
- Data comes from public third-party APIs and may be delayed, incomplete, rate-limited, or temporarily unavailable. A provider error is reported rather than silently switching data sources.
- Cached analysis and provider responses expire from shared Upstash Redis after 5 minutes; set both Upstash credentials in the server environment.
- The watchlist is stored in browser `localStorage`; clearing site data removes it, and entries are not shared between browsers or devices.

## Roadmap

1. Add wallet attribution strategies and pagination for broader DEX swap coverage.
2. Add cache invalidation controls and provider-coverage metrics.
3. Evaluate the heuristic against labeled wallet histories and add portfolio-level activity summaries.
