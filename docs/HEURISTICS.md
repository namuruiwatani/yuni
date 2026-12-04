# YUNI Wallet Flags: Heuristic Rules

YUNI flags are descriptive signals based on available on-chain data, not conclusions about a wallet owner's intent. They do not prove that an address belongs to a particular person or that a transfer was a buy or sell. The heuristic is not investment advice.

The implementation is `scoreWallet(swaps, nowSeconds?)` in `lib/heuristics.ts`.

## How completed trades are formed

1. Events with invalid or negative timestamps are discarded. Remaining events are sorted by time, preserving their original order when timestamps are equal.
2. Each `buy` creates an open lot for that token address.
3. A `sell` closes earlier open lots for the same token using FIFO: the oldest purchase is matched first. Partial sell quantity is allocated across open lots.
4. A sell without an earlier buy is ignored. An open buy with no later sell does not form a completed trade and is excluded from holding-time and P&L calculations.
5. If buy/sell quantities are unknown or invalid, the implementation may still match the event to an entire lot. Partial volumes in incomplete data can therefore be estimated inaccurately.

Each FIFO match becomes a `CompletedWalletTrade` record with `boughtAt`, `soldAt`, and `durationSeconds`. This counts matched trade records, not necessarily unique transactions: one partial sell can produce multiple matches.

## P&L calculation

For each completed pair:

1. If a positive USD price is available for both the buy and sell, P&L is `((sellPriceUsd - buyPriceUsd) / buyPriceUsd) × 100`.
2. Otherwise, P&L can be calculated in a quote token only when both sides have positive token and quote amounts and the quote asset is the same. The calculation compares the quote amount per target token at purchase and sale.
3. If comparable prices/amounts are unavailable, P&L is `null` and `pnlSource` is `unavailable`. The heuristic does not invent a price or compare non-equivalent assets.

## Flag rules

Rules are evaluated in this priority order.

### Red

A wallet receives `red` when at least one of the following is true:

- **Quick close:** any completed trade was held for strictly less than 3 hours. P&L is not required for this rule.
- **Short losing trade:** holding time is strictly less than 24 hours and known P&L is strictly less than `-20%`.

Thresholds are strict: exactly 3 hours does not trigger the quick-hold rule; exactly `-20%` does not trigger the loss rule; and exactly 24 hours does not count as a short trade for the loss rule. Red takes priority over green/yellow. If both red rules apply, the reason describes the first quick trade; if only the loss rule applies, the trade with the most negative qualifying P&L is selected.

### Green

A wallet receives `green` only when **every** completed trade:

- was held for strictly more than 3 days; and
- has a known, positive P&L.

A single short, unprofitable, or unpriced completed trade prevents a green flag.

### Yellow

A wallet receives `yellow` when it has at least one completed buy→sell pair but does not meet the red or green rules. Examples include intermediate holding periods, a long losing trade, or unavailable P&L.

### Unknown

A wallet receives `unknown` when FIFO matching produces no completed buy→sell pairs. Open buys alone or sells without a known earlier buy are not enough.

## Experience and low activity

The implementation separately counts completed FIFO matches whose sell date falls within the previous 90 days. Only sells that are not in the future are counted. If the count is below **5**, `lowActivity` is set to `true` and `Low activity` is appended to the reason.

Low activity does not replace or hide the main flag: a wallet may have both `red` and `lowActivity: true`. Older completed trades can still affect red/green/yellow selection even when they are outside the 90-day activity count.

## Examples

| History                                                                  | Result    | Reason                                                                                |
| ------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------- |
| Buy, then sell after 2 h 15 min, P&L `+10%`                              | `red`     | The quick-hold rule applies regardless of profitability.                              |
| Buy, then sell after 12 hours, P&L `-35%`                                | `red`     | Holding is under 24 hours and loss is below `-20%`.                                   |
| Sell exactly 3 hours later, P&L `+10%`                                   | `yellow`  | The strict `< 3h` condition is false; holding is too short for green.                 |
| Sell after 12 hours, P&L exactly `-20%`                                  | `yellow`  | The loss rule requires strictly less than `-20%`.                                     |
| Sell exactly 24 hours later, P&L `-50%`                                  | `yellow`  | The loss rule requires strictly less than 24 hours; quick-hold does not apply either. |
| Every completed trade was held for more than 3 days and has positive P&L | `green`   | Both green conditions are met for every pair.                                         |
| One long trade is losing or has unknown P&L                              | `yellow`  | Green requires known positive P&L for every pair.                                     |
| Only a buy, or only a sell with no earlier buy                           | `unknown` | There is no completed pair from which to measure holding time.                        |

The reason includes a representative trade, duration, and P&L, for example: `Quick-risk trade: sold after 2h 15m, -35% USD.` If P&L cannot be calculated, the reason reports `P&L unavailable`.

## Known false positives

The heuristic observes events, not intent. Misinterpretation risk is especially high for the Etherscan transfer fallback: it is used when Bitquery returns no swaps within the lookback, and transfer direction is then used as a proxy for trading direction.

- **An airdrop interpreted as a buy.** In transfer-fallback mode, any incoming token transfer may become a `buy` event even though the user may not have purchased anything.
- **A transfer between a user's own wallets interpreted as a sale.** An outgoing token transfer may simply move funds to another wallet controlled by the same person. The application does not determine common ownership between addresses.
- **A bridge, custodian, vault, or exchange deposit interpreted as a sale.** An outgoing transfer may be a movement/deposit; an incoming transfer may be a withdrawal/return rather than a trade.
- **LP and contract operations.** Adding/removing liquidity, token migrations, vesting, and contract interactions may appear as incoming/outgoing movements in the transfer fallback.
- **Missed DEX trades.** A swap may be absent if Bitquery does not index the DEX, chain, or trade, or if the wallet address differs from `Transaction.From`. The fallback may then activate and interpret other transfers as buys/sells.
- **Incomplete amounts and decimals.** Missing or invalid amounts can make partial FIFO matching approximate. Raw provider amounts are not normalized by token decimals here.
- **Incomparable P&L.** If a trade lacks USD prices on both sides and does not use the same quote asset, P&L remains unknown. Such a pair cannot by itself produce green, but it does not necessarily trigger red.
- **Limited history.** The Bitquery wallet query returns at most 1,000 DEX trades over the previous 90 days. Etherscan `tokentx` is limited to the most recent 1,000 transfer rows; the fallback API does not apply a separate time boundary here. Truncation may omit the original purchase or a later sale.
- **Bundled/router trades.** Wallet attribution and multiple trade legs in one transaction may not fit the simple model of “initiator is trader, one event pair is one position.”

The reason reports the duration and P&L used by the heuristic, but should not be treated as an accusation of a “dump,” proof of a strategy, or a prediction.

## How the heuristic is tested

`lib/heuristics.test.ts` uses deterministic synthetic events. Tests pass a fixed `nowSeconds` so checks of the 90-day window do not depend on the time when they run. The suite covers:

- quick holding periods and reason formatting;
- exact boundaries at 3 hours, 24 hours, and `-20%`;
- the short losing-trade red rule;
- green only for profitable holdings longer than 3 days;
- yellow for long losing trades;
- USD P&L, quote-token P&L, and unavailable P&L;
- `lowActivity`, counting only recent completed trades, and the threshold of 5;
- FIFO with partial sells, event sorting, and matching tokens independently;
- `unknown` when there is no completed pair.

These tests verify the function's contract on prepared examples; they do not validate accuracy against labeled real-world wallets. Thresholds are explainable heuristic settings, not a statistical model.

### Labeled synthetic rule-conformance evaluation

`docs/samples/heuristic-evaluation.json` contains 13 **synthetic** labeled scenarios designed to exercise the documented boundaries: three red, six yellow, three green, and one unknown. `lib/heuristic-evaluation.ts` builds a confusion matrix by comparing each expected label with `scoreWallet()`; `lib/heuristic-evaluation.test.ts` asserts the matrix remains diagonal for this fixture:

| Expected label | Predicted red | Predicted yellow | Predicted green | Predicted unknown |
| -------------- | ------------: | ---------------: | --------------: | ----------------: |
| Red (3)        |             3 |                0 |               0 |                 0 |
| Yellow (6)     |             0 |                6 |               0 |                 0 |
| Green (3)      |             0 |                0 |               3 |                 0 |
| Unknown (1)    |             0 |                0 |               0 |                 1 |

This 13/13 result is a **rule-conformance check on hand-constructed synthetic data**, not an estimate of predictive accuracy, precision, recall, or real-wallet behavior. No labeled real-world wallet histories are included. A meaningful real-world evaluation would require a documented, privacy-safe dataset with independently reviewed labels and an agreed definition of what each flag is meant to classify.
