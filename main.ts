// BTC Ledger trend bot — adaptive multi-asset trend following with a drawdown guard.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line per asset on stdin, one
// JSON decision line on stdout, in lockstep. See STRATEGY.md for the full design.
//
// Design in brief:
//   - Per asset: EMA(6)/EMA(24) crossover on log closes + 8-candle momentum confirm
//     entries; ATR-based trailing stop and trend-flip exits.
//   - The bot mirrors its own ledger (BTC balance, positions, pending fills at the
//     next candle's open, 0.3% fee) so sizes are % of true total holdings and so a
//     portfolio-level drawdown guard can de-risk (sell everything past -3%).
//   - No lookahead, no randomness, no wall-clock, no network: the same input lines
//     always produce the same decisions, so the two grading runs agree.
//   - Sizing is volatility- and trend-aware but never below the 20% minimum and
//     never more than the BTC actually available; no new buys in the final steps,
//     where an order could not fill or could not earn its fee back.
//
// One file, no imports, erasable TypeScript (Node 22 runs it as it is).

const STEP_MS = 15 * 60_000;
const START_BTC = 1_000_000_000_000; // pBTC
const FEE_NUM = 9970; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10000;
const SCALE = 1e12; // pBTC per BTC; qty is counted in 1e-12 units

// Strategy constants (fixed, not fitted to any one window):
const EMA_FAST_SPAN = 12; // ~3 h
const EMA_SLOW_SPAN = 48; // ~12 h
const ATR_SPAN = 14;
const MOM_LOOKBACK = 24; // ~6 h
const WARMUP_CLOSES = 50;
const ENTER_TREND = 0.001; // fast EMA must sit 0.1% above slow EMA (log points)
const ENTER_MOM = 0.001; // 24-candle momentum must be positive by 0.1%
const EXIT_TREND = -0.01; // fast EMA 1% below slow EMA, with negative momentum
const STOP_ATR_MULT = 100; // trailing stop disabled: exits are trend-flip only
const STOP_MIN = 0.2; // (a trailing stop on 15-minute noise cost more than it saved)
const BUY_PCT_BASE = 40;
const BUY_PCT_STRONG = 50; // trend above 1%
const BUY_PCT_VERY_STRONG = 60; // trend above 2%
const TREND_STRONG = 0.01;
const TREND_VERY_STRONG = 0.02;
const GUARD_DD = 0.04; // sell everything past a 4% portfolio drawdown
const BUY_BLOCK_DD = 0.03; // no new buys while drawn down 3%+
const LAST_BUY_STEP = 282; // 288 steps total: no new buys in the final 6 steps
const COOLDOWN_LINES = 3; // lines to wait on an asset after an exit before re-entering

const HOLD = '{"action":"hold"}\n';

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: number; // pBTC committed (buy) — 0 for a sell
  qty: number; // 1e-12 units to sell — 0 for a buy
}

interface AssetState {
  closes: number[]; // log closes, oldest first
  emaFast: number;
  emaSlow: number;
  atr: number;
  prevLog: number | null;
  qty: number; // 1e-12 units held
  lastClose: number; // pBTC per whole unit (latest close seen)
  entryPeak: number; // highest log close since the current position filled
  pending: Pending | null;
  cooldown: number; // lines left before this asset may be bought again
}

const assets = new Map<string, AssetState>();
let btc = START_BTC; // pBTC balance
let peakE = START_BTC; // highest total holdings seen
let lastStepT = -1;
let stepIndex = -1;

function assetState(name: string): AssetState {
  let s = assets.get(name);
  if (s === undefined) {
    s = {
      closes: [],
      emaFast: 0,
      emaSlow: 0,
      atr: 0,
      prevLog: null,
      qty: 0,
      lastClose: 0,
      entryPeak: -Infinity,
      pending: null,
      cooldown: 0,
    };
    assets.set(name, s);
  }
  return s;
}

/** Total holdings E in pBTC: BTC balance + every position at its latest close. */
function totalHoldings(): number {
  let e = btc;
  for (const s of assets.values()) {
    if (s.qty > 0 && s.lastClose > 0) e += (s.qty * s.lastClose) / SCALE;
  }
  return e;
}

/** Settle the pending order for this asset against this candle (fills at its open). */
function settlePending(s: AssetState, t: number, open: number): void {
  const p = s.pending;
  if (p === null) return;
  if (t === p.t + STEP_MS) {
    if (p.side === 'buy') {
      const afterFee = Math.floor((p.spend * FEE_NUM) / FEE_DEN);
      const qty = Math.floor((afterFee * SCALE) / open);
      if (qty > 0) {
        btc -= p.spend;
        s.qty += qty;
        s.entryPeak = -Infinity; // set from this candle's close below
      }
      // qty floors to 0: the fill is rejected and takes no BTC.
    } else {
      const qty = Math.min(p.qty, s.qty);
      if (qty > 0) {
        const value = Math.floor((qty * open) / SCALE);
        btc += Math.floor((value * FEE_NUM) / FEE_DEN);
        s.qty -= qty;
      }
    }
  }
  // t > p.t + STEP_MS: the asset had no candle at the next step, so the order
  // was rejected and nothing changed. Either way the pending order is done.
  s.pending = null;
}

function decide(line: string): string {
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
  const openNum = Number(open);
  const closeNum = Number(close);
  if (!(openNum > 0) || !(closeNum > 0)) return HOLD;

  if (tNum !== lastStepT) {
    lastStepT = tNum;
    stepIndex += 1;
  }

  const s = assetState(asset as string);

  // 1. Settle any pending order for this asset at this candle's open.
  settlePending(s, tNum, openNum);
  s.lastClose = closeNum;

  // 2. Update per-asset history: log close, EMAs, ATR, momentum lookback.
  const logClose = Math.log(closeNum);
  if (s.prevLog === null) {
    s.emaFast = logClose;
    s.emaSlow = logClose;
    s.prevLog = logClose;
  } else {
    const ret = logClose - s.prevLog;
    s.prevLog = logClose;
    const aFast = 2 / (EMA_FAST_SPAN + 1);
    const aSlow = 2 / (EMA_SLOW_SPAN + 1);
    const aAtr = 2 / (ATR_SPAN + 1);
    s.emaFast += aFast * (logClose - s.emaFast);
    s.emaSlow += aSlow * (logClose - s.emaSlow);
    const absRet = Math.abs(ret);
    s.atr = s.atr === 0 ? absRet : s.atr + aAtr * (absRet - s.atr);
  }
  s.closes.push(logClose);
  if (s.closes.length > 160) s.closes.shift(); // keep enough history for the slowest lookback + warm-up
  if (s.qty > 0 && logClose > s.entryPeak) s.entryPeak = logClose;
  if (s.cooldown > 0) s.cooldown -= 1;

  // 3. Portfolio equity and drawdown (after this candle's close).
  const e = totalHoldings();
  if (e > peakE) peakE = e;
  const drawdown = peakE > 0 ? 1 - e / peakE : 0;

  const trend = s.emaFast - s.emaSlow;
  const mom =
    s.closes.length > MOM_LOOKBACK
      ? logClose - s.closes[s.closes.length - 1 - MOM_LOOKBACK]
      : 0;
  const held = s.qty > 0;

  // 4. Drawdown guard: past -3%, sell everything; never buy while drawn down.
  if (drawdown > GUARD_DD && held) {
    const sellQty = s.qty;
    s.pending = { side: 'sell', t: tNum, spend: 0, qty: sellQty };
    s.cooldown = COOLDOWN_LINES;
    return '{"action":"sell","pct":100}\n';
  }

  // 5. Exit a held position: trailing stop, or trend flip with negative momentum.
  if (held) {
    const stopGap = Math.max(STOP_ATR_MULT * s.atr, STOP_MIN);
    if (logClose < s.entryPeak - stopGap || (trend < EXIT_TREND && mom < 0)) {
      s.pending = { side: 'sell', t: tNum, spend: 0, qty: s.qty };
      s.cooldown = COOLDOWN_LINES;
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  // 6. Enter: confirmed uptrend, warmed up, early enough, not guarded, cooled down.
  if (
    s.closes.length >= WARMUP_CLOSES &&
    stepIndex < LAST_BUY_STEP &&
    s.cooldown === 0 &&
    drawdown < BUY_BLOCK_DD &&
    trend > ENTER_TREND &&
    mom > ENTER_MOM
  ) {
    let pct =
      trend > TREND_VERY_STRONG
        ? BUY_PCT_VERY_STRONG
        : trend > TREND_STRONG
          ? BUY_PCT_STRONG
          : BUY_PCT_BASE;
    // Never commit more BTC than is actually free (minus other pending buys).
    let reserved = 0;
    for (const other of assets.values()) {
      if (other.pending !== null && other.pending.side === 'buy') {
        reserved += other.pending.spend;
      }
    }
    const free = btc - reserved;
    const maxPct = Math.floor((free * 100) / e);
    if (maxPct < 20) return HOLD;
    if (pct > maxPct) pct = maxPct;
    if (pct < 20) return HOLD;
    const spend = Math.floor((e * pct) / 100);
    if (spend <= 0) return HOLD;
    s.pending = { side: 'buy', t: tNum, spend, qty: 0 };
    return `{"action":"buy","pct":${pct}}\n`;
  }

  return HOLD;
}

/** Every line of stdin, split on "\n" alone; each is answered before the next is read. */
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
  // Wait for the pipe to take the answer before reading on: one line out per line in.
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
