# btc-ledger-trend-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/abbinaruto/btc-ledger-trend-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/abbinaruto/btc-ledger-trend-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Adaptive trend-following bot for the BTC Ledger bounty: it trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper money. Entries need a confirmed medium-term uptrend (EMA-12 above EMA-48 plus positive 24-candle momentum); exits happen only on a real trend flip, because trailing stops on 15-minute noise cost more in whipsaw fees than they saved. A portfolio-level drawdown guard sells everything past a 4% drawdown. Sizes are 40–60% of total holdings depending on trend strength. No lookahead, no randomness, no network: the same candles always give the same decisions. See STRATEGY.md for the full design. On the practice window it scored 1,062,324,499,399 pBTC (final 1.0891 BTC, worst drawdown 2.46%, 3 trades), against 620,892,344,722 for the house momentum baseline.

## Run it

```sh
node main.ts < candles.ndjson
```

Node 22 or later, standard library only. `main.ts` reads one JSON candle per line on stdin (`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`, prices in pBTC) and writes exactly one JSON decision per line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`), then exits at end of input.

---

<sub>Entered on [make.fun](https://make.fun/?ref=x4x7sknz&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
