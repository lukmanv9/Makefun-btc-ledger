# Makefun-btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lukmanv9/Makefun-btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lukmanv9/Makefun-btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's "BTC Ledger: Trade 14 Assets, Keep the Most
BTC" bounty. It starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles, paying a 0.3% fee per trade. It is scored
on the BTC it finishes with times one minus its worst drawdown.

The bot is a patient trend rider: it buys an asset only when its multi-hour
trend is up and rising and its six-hour return clears a volatility-sized
hurdle, takes the whole position at once, and holds it until the trend breaks,
a wide trailing stop is hit, or a portfolio drawdown brake fires. It holds
BTC whenever no asset earns a position. See STRATEGY.md for the full
description of how it decides.

## Run it

The bot reads one JSON candle per line on stdin and writes exactly one JSON
decision per line on stdout. It runs on Node.js 22.18 or later, standard
library only, with no network.

```sh
node main.ts
```

## Practice result

On the kit's practice window (1–4 Dec 2026, 288 steps) it scores
1,039,064,271 pBTC (1.039064 BTC): final 1.060497 BTC with a worst drawdown
of 2.0210%, from 10 filled trades. The hold baseline scores exactly
1.000000 BTC and the kit's one-candle momentum baseline 0.620892 BTC on the
same window.

---

<sub>Entered on [make.fun](https://make.fun/?ref=g1j7zy4h&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
