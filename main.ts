// BTC Ledger bot: a patient trend rider that buys an asset only when its
// multi-hour trend is up and rising and its six-hour return clears a
// volatility-sized hurdle, takes the whole position at once, and then holds
// it until the trend breaks, a wide trailing stop is hit, or a portfolio
// drawdown brake fires. It holds BTC (the numeraire) whenever no asset earns
// a position, so a flat or falling market costs it nothing but the trades it
// already made. It never trades on a single candle: one 15-minute move is
// noise next to the 0.3% fee, so every signal reads hours of candles.
//
// The bot keeps its own books, exactly as the replay does: a BTC balance, a
// quantity per asset, the latest close per asset, and one pending order per
// asset. An order decided on a line fills at the open of that asset's next
// candle, so when a line arrives the bot first settles the order its last
// line for that asset left waiting (filled when this line is the very next
// step, rejected when a step was skipped), then marks the new close, then
// decides. Every price and amount is a BigInt; no float ever touches a
// price, a quantity or a balance.

const STEP_MS = 900_000;
const START_PBTC = 10n ** 12n;
const QTY_PER_UNIT = 10n ** 12n;
const FEE_NUM = 9_970n;
const FEE_DEN = 10_000n;
const BPS = 10_000n;

// How the bot reads the market. All windows are counts of 15-minute candles.
const SMA_SHORT = 8; // 2 hours: the fast average
const SMA_LONG = 24; // 6 hours: the slow average that defines the trend
const RET_WINDOW = 24; // 6 hours: the return the entry test reads
const VOL_WINDOW = 16; // 4 hours: the window the volatility hurdle is averaged over
const HISTORY = 48; // closes kept per asset: more than any window the bot reads
// A move counts only when it clears the larger of a floor and a multiple of
// recent volatility, so a quiet market does not invite noise trades and a
// wild one does not invite trades on its ordinary chop.
const ENTRY_MIN_BPS = 120n; // 1.20% over RET_WINDOW, at the least
const ENTRY_VOL_MULT = 4n; // or four times the mean absolute 15-minute move
// A position is closed when its price gives back 5% from the highest close
// seen since the position opened: a wide stop, so ordinary pullbacks inside
// an uptrend do not shake it out. The trend break below is the usual exit.
const TRAIL_STOP_BPS = 500n;
// An entry takes 40% of total holdings at once (or 20% when that is all the
// free BTC allows), and there is no second chunk: a position is opened once
// and held until an exit fires.
const BUY_PCT = 40;
// The portfolio brake: when total holdings fall 2.5% under their peak, every
// position is closed and no new one is opened for 48 steps (12 hours), after
// which the peak is re-based to the holdings then and trading resumes. The
// score already keeps the worst drawdown, so the brake only stops it
// deepening while the market is against the bot.
const DD_BRAKE_BPS = 250n;
const COOLDOWN_STEPS = 48;

const HOLD = { action: 'hold' } as const;

const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;
const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;

/** Basis points of `a` against `b` (a/b - 1, scaled by 10000), exact integers. */
function bpsOf(a: bigint, b: bigint): bigint {
  return ((a - b) * BPS) / b;
}

/** The mean of the last `n` closes, floored; null when fewer than n are kept. */
function sma(closes: readonly bigint[], n: number): bigint | null {
  if (closes.length < n) return null;
  let s = 0n;
  for (let i = closes.length - n; i < closes.length; i++) s += closes[i]!;
  return s / BigInt(n);
}

/** The mean absolute one-step return over the last `n` intervals, in basis points. */
function meanAbsMoveBps(closes: readonly bigint[], n: number): bigint {
  const intervals = Math.min(n, closes.length - 1);
  if (intervals <= 0) return 0n;
  let s = 0n;
  for (let i = closes.length - intervals; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    s += (cur >= prev ? cur - prev : prev - cur) * BPS / prev;
  }
  return s / BigInt(intervals);
}

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity. */
  amount: bigint;
  /** The close time of the line the order was decided on. */
  t: number;
}

interface AssetBook {
  closes: bigint[];
  qty: bigint;
  pending: Pending | null;
  latest: bigint;
  /** The highest close seen since the position opened (0 when flat). */
  peakClose: bigint;
}

const books = new Map<string, AssetBook>();
function book(asset: string): AssetBook {
  let b = books.get(asset);
  if (b === undefined) {
    b = { closes: [], qty: 0n, pending: null, latest: 0n, peakClose: 0n };
    books.set(asset, b);
  }
  return b;
}

let btc = START_PBTC;
let firstT = -1;
let peakEquity = START_PBTC;
let braked = false;
let coolUntilStep = -1;

/** Total holdings: the BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const b of books.values()) if (b.qty > 0n && b.latest > 0n) e += valueOf(b.qty, b.latest);
  return e;
}

/** The BTC still free to spend: the balance less the buys still waiting to fill. */
function freeBtc(): bigint {
  let waiting = 0n;
  for (const b of books.values()) if (b.pending !== null && b.pending.side === 'buy') waiting += b.pending.amount;
  return btc - waiting;
}

/** Settle the order this asset's previous line left waiting, against this candle's open. */
function settle(b: AssetBook, open: bigint, t: number): void {
  const p = b.pending;
  if (p === null) return;
  b.pending = null;
  if (t !== p.t + STEP_MS) return; // a step was skipped: the order never filled
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * QTY_PER_UNIT) / open;
    if (q === 0n) return; // the fill floored to nothing: the buy takes no BTC
    btc -= p.amount;
    b.qty += q;
    if (b.peakClose === 0n) b.peakClose = b.latest;
  } else {
    const gross = valueOf(p.amount, open);
    btc += afterFee(gross);
    b.qty -= p.amount;
    if (b.qty === 0n) b.peakClose = 0n;
  }
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  if (firstT < 0) firstT = tNum;
  const step = Math.floor((tNum - firstT) / STEP_MS);
  const b = book(asset);
  const o = BigInt(open);
  const k = BigInt(close);

  // The order from this asset's last line filled at this candle's open (or
  // was rejected for a skipped step), before anything is marked or decided.
  settle(b, o, tNum);
  b.latest = k;
  b.closes.push(k);
  if (b.closes.length > HISTORY) b.closes.shift();
  if (b.qty > 0n) {
    if (k > b.peakClose) b.peakClose = k;
  } else {
    b.peakClose = 0n;
  }

  const e = equity();
  if (e > peakEquity) peakEquity = e;
  const ddBps = peakEquity > 0n ? ((peakEquity - e) * BPS) / peakEquity : 0n;
  if (!braked && ddBps > DD_BRAKE_BPS) {
    braked = true;
    coolUntilStep = step + COOLDOWN_STEPS;
  }
  if (braked && step >= coolUntilStep) {
    braked = false;
    peakEquity = e;
  }

  // An exit always wins over an entry, and a pending order is never doubled.
  // When the position is held and no exit fires, the code falls through to
  // the scale-in test below instead of holding outright.
  if (b.qty > 0n && b.pending === null) {
    const sShort = sma(b.closes, SMA_SHORT);
    const sLong = sma(b.closes, SMA_LONG);
    // The trend is broken only when the price and the fast average are both
    // under the slow average: a dip of the price alone is a pullback, not a
    // reversal, and selling it is what churns the book.
    const trendBroken = sShort !== null && sLong !== null && k < sLong && sShort < sLong;
    const stopHit = b.peakClose > 0n && k * BPS < b.peakClose * (BPS - TRAIL_STOP_BPS);
    if (braked || trendBroken || stopHit) {
      b.pending = { side: 'sell', amount: b.qty, t: tNum };
      return { action: 'sell', pct: 100 };
    }
  }

  if (b.pending !== null || braked) return HOLD;
  if (b.qty > 0n) return HOLD; // one entry per position: no second chunk
  if (b.closes.length <= RET_WINDOW) return HOLD;
  const sShort = sma(b.closes, SMA_SHORT);
  const sLong = sma(b.closes, SMA_LONG);
  const ago = b.closes[b.closes.length - 1 - RET_WINDOW]!;
  const ret = bpsOf(k, ago);
  const vol = meanAbsMoveBps(b.closes, VOL_WINDOW);
  const entryThr = ENTRY_MIN_BPS > ENTRY_VOL_MULT * vol ? ENTRY_MIN_BPS : ENTRY_VOL_MULT * vol;
  if (sShort === null || sLong === null) return HOLD;
  // The trend must be up and rising: the price above both averages and the
  // fast average above the slow one, with a six-hour return that clears the
  // volatility hurdle.
  if (!(k > sLong && k > sShort && sShort > sLong && ret > entryThr)) return HOLD;

  // One entry of up to 40% of holdings. When the free BTC cannot cover 40%,
  // take 20% instead so a third trending asset still gets a position.
  const spend40 = (e * BigInt(BUY_PCT)) / 100n;
  const free = freeBtc();
  if (spend40 <= free) {
    b.pending = { side: 'buy', amount: spend40, t: tNum };
    return { action: 'buy', pct: BUY_PCT };
  }
  const spend20 = (e * 20n) / 100n;
  if (spend20 <= free) {
    b.pending = { side: 'buy', amount: spend20, t: tNum };
    return { action: 'buy', pct: 20 };
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
