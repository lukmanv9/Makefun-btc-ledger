# Strategy: patient trend rider

## The idea in one paragraph

The bot only owns an asset when that asset is in a clear multi-hour uptrend
against BTC, and it holds the position until the trend breaks. It never trades
on a single 15-minute candle: one candle is noise next to the 0.3% fee, so
every signal reads hours of candles, and every threshold is sized against
recent volatility so a quiet market and a wild one are judged by their own
chop. When no asset earns a position the bot holds BTC, which is the
numeraire here, so a flat or falling market costs it nothing but the trades
it already made.

## What it tracks

The bot keeps its own books, exactly as the replay does, because it is never
told its balance: a BTC balance, a quantity per asset, the latest close per
asset, one pending order per asset, and the last 48 closes per asset. An order
decided on a line fills at the open of that asset's next candle, so when a
line arrives the bot first settles the order its last line for that asset left
waiting (filled when this line is the very next step, rejected when a step was
skipped), then marks the new close, then decides. Every price and amount is a
BigInt; no float ever touches a price, a quantity or a balance.

## Entry

An asset is bought only when all four hold on its line:

1. **Trend up.** The close is above the 24-candle (6-hour) average, and the
   8-candle (2-hour) average is above the 24-candle average, so the trend is
   up and rising, not just above a flat line.
2. **Momentum.** The 24-candle return clears a hurdle: the larger of 1.20%
   and four times the mean absolute 15-minute move of the last 16 candles.
   A choppy asset must therefore move further to earn an entry than a calm
   one, because its ordinary chop is bigger.
3. **Flat.** The bot holds none of the asset and has no order waiting for it.
4. **Not braked.** The portfolio drawdown brake (below) is off.

The buy takes 40% of total holdings at once (or 20% when that is all the
free BTC allows, so a third trending asset still gets a position). There is
no second chunk: a position is opened once and held until an exit fires.

## Exit

A position is sold in full (100% of holdings, which always closes the whole
position) when any one fires:

1. **Trend broken.** The close and the 8-candle average are both under the
   24-candle average. A dip of the price alone is a pullback, not a
   reversal, and selling it is what churns the book, so the exit waits for
   the fast average to confirm the turn.
2. **Trailing stop.** The close gives back 5% from the highest close seen
   since the position opened. The stop is wide on purpose: ordinary
   pullbacks inside an uptrend must not shake the position out.
3. **Drawdown brake.** Total holdings fall more than 2.5% under their peak.
   Every position is then closed and no new one is opened for 48 steps
   (12 hours), after which the peak is re-based to the holdings then and
   trading resumes. The score already keeps the worst drawdown, so the brake
   only stops it deepening while the market is against the bot.

## What it does not do

It never shorts (the market offers no short), never trades on volume (the
recordings carry none), never uses the high or low except as the rules'
information (only open and close fill or mark), and never touches a price
with a float. It answers every line, including one it cannot parse, with a
hold, reads stdin until end of input, then exits, and holds no randomness, so
two runs on the same candles give the same decision on every line.

## Practice result

On the kit's practice window (1–4 Dec 2026, 288 steps) the bot scores
1,039,064,271 pBTC (1.039064 BTC): final 1.060497 BTC with a worst drawdown
of 2.0210%, from 10 filled trades. The hold baseline scores exactly
1.000000 BTC and the kit's one-candle momentum baseline 0.620892 BTC on the
same window.
