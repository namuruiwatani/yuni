# YUNI

YUNI is an on-chain analytics dashboard for reviewing recent token buyers and wallet trading behavior. It helps users quickly identify wallets with short holding periods by pairing verified, indexed DEX swap events for the same token, while clearly labeling an ERC-20 transfer fallback when no DEX swaps are returned; its flags are explainable heuristics, not proof of intent or a prediction of future performance.

## Screenshots

The images below are placeholders. Replace them with screenshots captured from the running app.

![YUNI dashboard screenshot placeholder](docs/screenshots/dashboard-placeholder.png)

![YUNI analysis results screenshot placeholder](docs/screenshots/results-placeholder.png)

## Wallet flags

For a DEX swap, YUNI records the token sold as a `sell` event and the token received as a `buy` event. For each token, events are ordered by timestamp and each sell is paired FIFO with the earliest unmatched preceding buy. The shortest completed holding period found across the wallet's history determines its flag:

| Flag        | Rule                                                           |
| ----------- | -------------------------------------------------------------- |
| **Red**     | Sold a token less than 3 hours after the matching buy swap.    |
| **Yellow**  | Held for at least 3 hours and up to and including 3 days.      |
| **Green**   | Held for more than 3 days.                                     |
| **Unknown** | No complete buy/sell pair is available in the returned events. |

A quick completed hold makes the wallet red; otherwise, the shortest completed hold distinguishes yellow from green. The reason includes the measured interval, such as `Quick sell: sold a token after 2h 15m.` Only completed buy-to-next-sell pairs are scored; open positions do not establish a holding duration.

## Stack and architecture

- **Application:** Next.js App Router, React, TypeScript
- **UI:** Tailwind CSS and shadcn-style UI components
- **Charts:** Recharts
- **DEX discovery and wallet swaps:** Bitquery GraphQL `EVM(network: eth) { DEXTrades }`
- **Fallback history:** Etherscan V2 ERC-20 transfer endpoint (`tokentx`), used only when Bitquery returns no wallet swaps in the configured lookback
- **Caching:** process-local in-memory `Map` with a 5-minute TTL

Wallet-swap query used by `lib/bitquery-swaps.ts` (the API calculates `$since` from `days`):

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
          Currency {
            Symbol
            SmartContract
          }
        }
        Sell {
          Amount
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
    UI --> API[POST /api/analyze\nvalidate + 5m response cache]
    API -->|token: recent buyers, last 24h| BQ[Bitquery discovery]
    BQ -->|up to 20 wallets| SW[Bitquery DEXTrades\nlast 30 days per wallet]
    API -->|wallet: last 30 days| SW
    SW -->|one sell leg + one buy leg per token swap| N[Normalize swap events]
    SW -->|no events returned| ES[Etherscan tokentx fallback]
    ES --> N
    N --> H[FIFO buy-to-next-sell heuristic]
    H --> R[Analysis response + source label]
    R --> UI
```

The API validates the wallet/token address and request type before making provider calls. Token analysis discovers buyers from Bitquery over the previous 24 hours, then checks up to 20 wallets. Wallet history queries Bitquery for the previous 30 days. Swap results are normalized to token-specific buy/sell events, scored, and returned with a source label. If Bitquery returns no swaps, the API obtains ERC-20 transfers from Etherscan and uses transfer direction as a clearly labeled fallback; provider errors do not silently trigger that fallback. Etherscan rate-limit errors are retried up to two times. Provider calls have a 10-second timeout. Cache entries are local to each Node.js process and are cleared on restart.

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
   ETHERSCAN_CHAIN_ID=1
   ```

   `ETHERSCAN_CHAIN_ID` defaults to `1` (Ethereum mainnet) when omitted.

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
- DEX coverage and indexing vary by protocol and chain; this implementation targets Ethereum and can miss swaps, especially when wallet attribution differs from the transaction sender.
- The wallet query is capped at 1,000 returned DEX trades and examines a 30-day lookback. A truncated or incomplete provider result can affect FIFO pairing.
- Swaps involving native assets without a token contract are omitted from token-specific holding pairs. Symbols and raw amounts are provider values and are not converted for decimals or USD value.
- Etherscan transfer fallback is not equivalent to verified trading activity: a transfer may be an airdrop, bridge movement, or wallet transfer rather than a buy or sale.
- Data comes from public third-party APIs and may be delayed, incomplete, rate-limited, or temporarily unavailable. A provider error is reported rather than silently switching data sources.
- The in-memory cache lasts 5 minutes per server process and is cleared on restart.

## Roadmap

1. Add wallet attribution strategies and pagination for broader DEX swap coverage.
2. Add shared Redis caching and configurable chain/provider support.
3. Evaluate the heuristic against labeled wallet histories and add portfolio-level activity summaries.
