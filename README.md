# YUNI

YUNI is a small on-chain analytics dashboard for reviewing recent token buyers and wallet activity. It helps users spot wallets with short holding periods before spending time investigating them manually; its color flags are simple, explainable heuristics over public ERC-20 transfer data, not proof of trading intent.

## Screenshots

![YUNI dashboard screenshot placeholder](docs/screenshots/dashboard-placeholder.svg)

![YUNI analysis results screenshot placeholder](docs/screenshots/results-placeholder.svg)

## Wallet flags

YUNI pairs inbound and outbound ERC-20 transfers for each token and measures the time from the inbound event to the next outbound event. Events are ordered by timestamp; repeated buys are paired with sells in FIFO order. The shortest completed holding period found in the wallet history determines the flag:

| Flag        | Rule                                                                |
| ----------- | ------------------------------------------------------------------- |
| **Red**     | Sold a token less than 3 hours after the recorded inbound transfer. |
| **Yellow**  | Held for at least 3 hours and up to and including 3 days.           |
| **Green**   | Held for more than 3 days.                                          |
| **Unknown** | No complete inbound/outbound pair is available.                     |

If a wallet has several completed holding periods, any short holding can make the overall result red; otherwise the shortest measured period is used to distinguish yellow from green. Reasons include the measured duration, for example: `Quick sell: sold a token after 2h 15m.`

These events are **transfer-based proxies**, not verified swaps. An inbound transfer may be an airdrop or wallet-to-wallet transfer, and an outbound transfer may not be a sale. This limitation can affect both holding periods and flags.

## Stack and architecture

- **Application:** Next.js App Router, React, TypeScript
- **UI:** Tailwind CSS and shadcn-style UI components
- **Charts:** Recharts
- **Discovery:** Bitquery GraphQL (`DEXTrades`)
- **Wallet history:** Etherscan V2 ERC-20 transfer endpoint (`tokentx`)
- **Caching:** process-local in-memory `Map` with a 5-minute TTL

```mermaid
flowchart LR
    U[User] --> UI[Next.js dashboard]
    UI --> API[POST /api/analyze\nvalidate + 5m response cache]
    API -->|token: recent buyers, last 24h| BQ[Bitquery GraphQL]
    BQ -->|up to 20 wallets| ES[Etherscan V2 tokentx]
    API -->|wallet| ES
    ES --> N[Normalize transfers\ninbound = buy proxy\noutbound = sell proxy]
    N --> H[scoreWallet heuristic]
    H --> R[Analysis response]
    R --> UI
```

The API validates the `0x` + 40-hex address and the requested analysis type before calling providers. Token analysis discovers buyers over the previous 24 hours, limits history lookups to 20 wallets, and requests each wallet's ERC-20 transfers from Etherscan. Wallet analysis requests the supplied wallet's transfer history directly. Normalized events are scored and returned to the dashboard. Etherscan rate-limit responses are retried up to two times; provider calls have a 10-second timeout. The shared cache is local to each Node.js process, so it is not shared between replicas.

## Run locally

**Requirements:** Node.js 20.9 or newer and npm.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the environment template to `.env.local`:

   ```bash
   # PowerShell
   Copy-Item .env.example .env.local

   # macOS / Linux
   cp .env.example .env.local
   ```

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
- Data comes from public third-party APIs and may be delayed, incomplete, rate-limited, or temporarily unavailable.
- ERC-20 transfers do not necessarily represent buys or sells; transfer direction is used only as a transparent proxy.
- Token discovery currently covers Ethereum mainnet and the previous 24 hours. Token analysis checks at most 20 buyers.
- The in-memory cache lasts 5 minutes per server process and is cleared on restart.

## Roadmap

1. Use DEX swap events to confirm buys and sells instead of inferring them from transfer direction.
2. Add shared Redis caching and configurable chain/provider support.
3. Evaluate and tune the heuristic against complete, labeled wallet histories; add richer wallet activity summaries.
