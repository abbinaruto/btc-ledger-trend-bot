# STRATEGY.md — BTC Ledger trend bot

## Idea

The final window is three days of 15-minute candles for ETH, SOL and RAY quoted
in BTC, recorded after entries close. Nobody can see it in advance, so the bot
does not bet on any particular path: it follows the trend that is actually
showing, exits when the trend breaks, and protects the portfolio against
drawdowns, because the score is `final BTC × (1 − worst drawdown)` — a 5%
drawdown costs exactly as much as 5% of final BTC.

## Signals (per asset, from its own closes only)

- **Trend:** EMA(12) vs EMA(48) on log closes (~3 h vs ~12 h). Enter when the
  fast EMA sits more than 0.1% above the slow EMA.
- **Confirmation:** 24-candle (~6 h) log momentum must be positive by more than
  0.1%, so a single up-candle cannot trigger a buy.
- **Warm-up:** no entries until 50 closes per asset, so the slow EMA and the
  momentum lookback are meaningful.
- **Exits:** a trend flip only — fast EMA 1% below slow EMA with negative
  momentum. A trailing stop on 15-minute prices was tested and removed: with
  15-minute volatility of ~0.3–0.5%, a 1–2% stop fired on noise and the
  whipsaw fees cost more than the stop saved. After an exit the asset cools
  down for 3 lines before it may be bought again.
- **Sizing:** 40% of total holdings by default, 50% when the trend is above 1%,
  60% when above 2%. The size is always clamped to the BTC actually free, and
  never below the 20% minimum. In practice the first two buys take 40% each
  and the third is clamped to the remaining ~20%, so the bot ends up fully
  deployed across the three assets when all three trend up. Up to three
  positions may be held at once.
- **End of window:** no new buys in the final 6 steps (288 total), because an
  order decided that late cannot fill or cannot earn its fee back. Exits stay
  active; any position still held is sold by the replay at its latest close.

## Risk control

The bot mirrors its own ledger exactly as the replay does — BTC balance,
positions, pending fills at the next candle's open with the 0.3% fee — so it
always knows its true total holdings E (balance + positions at latest close)
and its peak. If the portfolio draws down more than 4% from its peak, the bot
sells every position and blocks new buys until the drawdown is under 3%.
This is the deliberate trade: it gives up some upside to keep the
`(1 − drawdown)` multiplier close to 1. On the practice window the bot made
3 trades, finished at 1.0891 BTC with a 2.46% worst drawdown (score 1.0623
× 10¹² pBTC), against 0.6209 for the house momentum baseline and 1.0000 for
never trading; on a synthetic inverted (downtrend) replay of the same window
it lost only ~3%, with the guard limiting the damage.

## What it does not do

- No lookahead: decisions use only candles already closed.
- No randomness, no clock, no network: the same input lines always give the
  same decisions, so the two grading runs agree.
- No fitting to the practice window: the thresholds above are round,
  first-principles values (a few tenths of a percent against 15-minute
  volatility of ~0.3–0.5%), not values tuned to maximise the practice score.
  The practice window is used only to check the bot behaves sanely and beats
  the house momentum baseline.
- No hard-coded schedule: the entries that top the practice leaderboard with
  dynamic-programming schedules tuned to the known practice candles cannot
  transfer to the final window, which is different data. This bot re-derives
  every decision from the candles it is actually given.
