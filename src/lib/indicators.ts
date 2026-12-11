import type { Bar } from "./api"

export interface Point {
  time: number
  value: number
}

/** Exponential moving average of closes, seeded with the SMA of the first `n` values. */
export function ema(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null)
  if (values.length < n) return out
  const k = 2 / (n + 1)
  let prev = 0
  for (let i = 0; i < n; i++) prev += values[i]
  prev /= n
  out[n - 1] = prev
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

const toPoints = (bars: Bar[], vals: (number | null)[]): Point[] => {
  const out: Point[] = []
  for (let i = 0; i < bars.length; i++) if (vals[i] != null) out.push({ time: bars[i].time, value: vals[i]! })
  return out
}

export function emaSeries(bars: Bar[], n: number): Point[] {
  return toPoints(bars, ema(bars.map((b) => b.close), n))
}

export interface MacdOut {
  macd: Point[]
  signal: Point[]
  hist: Point[]
}

/** MACD(12, 26, 9) on closes. */
export function macd(bars: Bar[], fast = 12, slow = 26, sig = 9): MacdOut {
  const c = bars.map((b) => b.close)
  const f = ema(c, fast)
  const s = ema(c, slow)
  const line = c.map((_, i) => (f[i] != null && s[i] != null ? f[i]! - s[i]! : null))
  const start = line.findIndex((v) => v != null)
  const signalVals: (number | null)[] = new Array(c.length).fill(null)
  if (start >= 0) {
    const e = ema(line.slice(start) as number[], sig)
    e.forEach((v, i) => { signalVals[start + i] = v })
  }
  const hist = line.map((v, i) => (v != null && signalVals[i] != null ? v - signalVals[i]! : null))
  return { macd: toPoints(bars, line), signal: toPoints(bars, signalVals), hist: toPoints(bars, hist) }
}

/** RSI with Wilder smoothing. */
export function rsi(bars: Bar[], n = 14): Point[] {
  const out: Point[] = []
  if (bars.length <= n) return out
  let gain = 0
  let loss = 0
  for (let i = 1; i <= n; i++) {
    const d = bars[i].close - bars[i - 1].close
    if (d > 0) gain += d
    else loss -= d
  }
  gain /= n
  loss /= n
  const val = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss))
  out.push({ time: bars[n].time, value: val() })
  for (let i = n + 1; i < bars.length; i++) {
    const d = bars[i].close - bars[i - 1].close
    gain = (gain * (n - 1) + Math.max(d, 0)) / n
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n
    out.push({ time: bars[i].time, value: val() })
  }
  return out
}

export interface Fvg {
  dir: "bull" | "bear"
  top: number
  bottom: number
  time: number // open time of the middle (impulse) candle
  formed: number // close time of the third candle: when the gap became known
}

/** Average true range over the `n` bars ending at index `i` (fewer at the start). */
export function atrAt(bars: Bar[], i: number, n = 14): number {
  let sum = 0
  let k = 0
  for (let j = Math.max(1, i - n + 1); j <= i; j++, k++) {
    const b = bars[j]
    const pc = bars[j - 1].close
    sum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc))
  }
  return k ? sum / k : bars[i].high - bars[i].low
}

/**
 * Fair value gaps from 3-candle patterns, as in the trading desk:
 *   bullish: low of candle 3 > high of candle 1  → zone [high c1, low c3]
 *   bearish: high of candle 3 < low of candle 1  → zone [high c3, low c1]
 * Only candles that closed by `now` form gaps. A gap is dropped once price trades through
 * the whole zone; `fill` bars (a finer series, also known by `now`) are used for that check.
 * Gaps smaller than `minAtr` × ATR(14) of the same timeframe, measured when the gap formed,
 * are ignored: thin gaps are noise. 0 keeps every gap.
 */
export function fvgs(bars: Bar[], stepSec: number, now: number, fill: Bar[] = [], max = 12, minAtr = 0): Fvg[] {
  const closed = bars.filter((b) => b.time + stepSec <= now)
  const out: Fvg[] = []
  for (let i = 2; i < closed.length; i++) {
    const a = closed[i - 2]
    const c = closed[i]
    let z: Fvg | null = null
    if (c.low > a.high) z = { dir: "bull", bottom: a.high, top: c.low, time: closed[i - 1].time, formed: c.time + stepSec }
    else if (c.high < a.low) z = { dir: "bear", bottom: c.high, top: a.low, time: closed[i - 1].time, formed: c.time + stepSec }
    if (!z) continue
    if (minAtr > 0 && z.top - z.bottom < minAtr * atrAt(closed, i)) continue
    let filled = false
    for (let k = i + 1; k < closed.length && !filled; k++) filled = z.dir === "bull" ? closed[k].low <= z.bottom : closed[k].high >= z.top
    for (let k = 0; k < fill.length && !filled; k++) {
      const b = fill[k]
      if (b.time < z.formed) continue
      filled = z.dir === "bull" ? b.low <= z.bottom : b.high >= z.top
    }
    if (!filled) out.push(z)
  }
  return out.slice(-max)
}
