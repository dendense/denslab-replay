// Inversion fair value gap (IFVG) setups with a checklist, to review a trade idea before taking it.
//
// A short setup needs, in this order (a long setup is the mirror image):
//   1. Liquidity sweep: price trades above a swing high, a finished session high or the previous day high.
//   2. Fair value gap: a bullish gap was left in the move up into that high.
//   3. Inversion: within 15 candles of the sweep, a candle closes below that gap.
//   4. HTF delivery: price had tapped a bearish M15/M30/H1/H4 gap that is still open.
//   5. Not too late: the inversion candle has not closed past TP1.
//
// Only closed candles are read and every level carries the bar at which it became known, so a setup
// seen in replay is the setup you would have seen live. The rules follow the public description of
// the IFVG method; this is an independent implementation.
import type { Bar } from "./api"
import { atrAt } from "./indicators"
import { pivots } from "@/replay/smt"

export const IFVG = {
  /** Fractal strength of the swings used as liquidity. */
  swing: 5,
  /** Candles allowed between the sweep and the inversion. */
  window: 15,
  /** How far back the move into the sweep may start, in candles. */
  leg: 30,
  /** Smallest chart gap that counts, × ATR(14). */
  minGapAtr: 0.1,
  /** Smallest higher-timeframe gap that counts, × ATR(14) of its timeframe. */
  minHtfAtr: 0.25,
  /** The inversion candle's volume is compared with the average of this many candles before it. */
  volLen: 20,
  /** Clear Targets needs TP1 at least this many R away. */
  minR: 1,
}

/** Sessions used as liquidity, in seconds from 00:00 UTC (20:00–04:00 and 04:00–10:30 at UTC−4). */
export const LIQ_SESSIONS = [
  { name: "ASIA", from: 0, to: 8 * 3600 },
  { name: "LON", from: 8 * 3600, to: 14.5 * 3600 },
] as const

export type LevelKind = "swing" | "ASIA" | "LON" | "PD"

export interface LiqLevel {
  side: "high" | "low"
  kind: LevelKind
  label: string
  price: number
  time: number // bar that made the level
  known: number // bar index from which the level may be used
  swept: number | null // bar index that took it
}

export interface HtfSeries {
  tf: string
  sec: number
  bars: Bar[]
}

/** true = met, false = not met, null = cannot be checked (no data). */
export type Check = boolean | null

export interface Checklist {
  sweep: Check
  htf: Check
  volume: Check
  ifvg: Check
  targets: Check
  smt: Check
}

export type SetupStatus = "active" | "tp1" | "tp2" | "stopped" | "replaced"

export interface IfvgSetup {
  dir: "long" | "short"
  time: number // open time of the inversion candle
  closed: number // its close time: when the setup became known
  entry: number
  sl: number
  slTime: number
  be: number | null
  tp1: number | null
  tp2: number | null
  gap: { top: number; bottom: number; time: number }
  sweep: { label: string; price: number; time: number }
  htfTf: string | null
  /** Inversion candle volume ÷ average volume. */
  volRatio: number | null
  /** Distance to TP1 in R. */
  rr1: number | null
  checks: Checklist
  status: SetupStatus
}

export interface IfvgOptions {
  requireHtf: boolean
  requireSmt: boolean
  bias: "both" | "long" | "short"
}

export interface IfvgResult {
  setups: IfvgSetup[]
  /** Session and previous-day levels not taken yet, newest of each kind. */
  liquidity: LiqLevel[]
}

const DAY = 86400
/** Trading day of a timestamp: the short Sunday session belongs to Monday. */
const dayOf = (t: number) => {
  const d = Math.floor(t / DAY)
  return new Date(d * DAY * 1000).getUTCDay() === 0 ? d + 1 : d
}

interface Range { hi: Bar; lo: Bar }
const widen = (r: Range | null, b: Bar): Range => (r ? { hi: b.high > r.hi.high ? b : r.hi, lo: b.low < r.lo.low ? b : r.lo } : { hi: b, lo: b })

/** Every liquidity level in the series, sorted by the bar at which it became known. */
export function liquidityLevels(bars: Bar[], swing = IFVG.swing): LiqLevel[] {
  const out: LiqLevel[] = []
  for (const p of pivots(bars, swing)) {
    out.push({ side: p.kind, kind: "swing", label: p.kind === "high" ? "Swing high" : "Swing low", price: p.price, time: p.time, known: p.index + swing + 1, swept: null })
  }
  if (!bars.length) return out
  const pair = (r: Range, kind: LevelKind, hi: string, lo: string, known: number) => {
    out.push({ side: "high", kind, label: hi, price: r.hi.high, time: r.hi.time, known, swept: null })
    out.push({ side: "low", kind, label: lo, price: r.lo.low, time: r.lo.time, known, swept: null })
  }
  // The first day and session may be cut off by the start of the data, so they are skipped.
  let day = dayOf(bars[0].time)
  let dayR: Range | null = null
  let dayWhole = false
  const start = bars[0].time
  const ses = LIQ_SESSIONS.map((s) => ({ s, key: -1, r: null as Range | null, done: false }))
  bars.forEach((b, i) => {
    const d = dayOf(b.time)
    if (d !== day) {
      if (dayR && dayWhole) pair(dayR, "PD", "PDH", "PDL", i)
      day = d
      dayR = null
      dayWhole = true
    }
    dayR = widen(dayR, b)
    const utcDay = Math.floor(b.time / DAY)
    const sec = b.time - utcDay * DAY
    for (const x of ses) {
      const inside = sec >= x.s.from && sec < x.s.to
      if (x.r && !x.done && (!inside || utcDay !== x.key)) {
        if (x.key * DAY + x.s.from >= start) pair(x.r, x.s.name, `${x.s.name}.H`, `${x.s.name}.L`, i)
        x.done = true
      }
      if (!inside) continue
      if (utcDay !== x.key) { x.key = utcDay; x.r = null; x.done = false }
      x.r = widen(x.r, b)
    }
  })
  return out.sort((a, b) => a.known - b.known)
}

interface HtfGap { dir: "bull" | "bear"; top: number; bottom: number; formed: number; tf: string; sec: number; tap: number }

/** Higher-timeframe gaps still open when the chart series starts or formed after that. */
function htfGaps(series: HtfSeries[], start: number, now: number): HtfGap[] {
  const out: HtfGap[] = []
  for (const h of series) {
    const c = h.bars.filter((b) => b.time + h.sec <= now)
    for (let i = 2; i < c.length; i++) {
      const a = c[i - 2]
      const z = c[i]
      const dir = z.low > a.high ? "bull" : z.high < a.low ? "bear" : null
      if (!dir) continue
      const top = dir === "bull" ? z.low : a.low
      const bottom = dir === "bull" ? a.high : z.high
      if (top - bottom < IFVG.minHtfAtr * atrAt(c, i)) continue
      const formed = z.time + h.sec
      // Filled before the chart series starts: never usable here.
      let dead = false
      for (let k = i + 1; k < c.length && c[k].time + h.sec <= start && !dead; k++) dead = dir === "bull" ? c[k].low <= bottom : c[k].high >= top
      if (!dead) out.push({ dir, top, bottom, formed, tf: h.tf, sec: h.sec, tap: -1 })
    }
  }
  return out.sort((a, b) => a.formed - b.formed)
}

interface Gap { dir: "bull" | "bear"; top: number; bottom: number; mid: number }

/**
 * SMT at the sweep: this symbol took the level while the correlated symbol left its own matching
 * high or low (within 3 candles of the level) untouched.
 */
function smtAtSweep(level: { side: "high" | "low"; time: number }, pair: Bar[], stepSec: number, swept: number, until: number): Check {
  const tol = 3 * stepSec
  const refEnd = Math.min(level.time + tol, swept - stepSec)
  if (!pair.length || pair[0].time > level.time - tol) return null
  const high = level.side === "high"
  let ref: number | null = null
  let ext: number | null = null
  for (const b of pair) {
    if (b.time < level.time - tol) continue
    if (b.time > until) break
    const v = high ? b.high : -b.low
    if (b.time <= refEnd) ref = ref == null ? v : Math.max(ref, v)
    else ext = ext == null ? v : Math.max(ext, v)
  }
  return ref == null || ext == null ? null : ext <= ref
}

const KIND_RANK: Record<LevelKind, number> = { PD: 3, LON: 2, ASIA: 2, swing: 1 }

/**
 * Walk the closed candles once and collect the setups.
 * `now` hides candles that are still forming; `pair` is the correlated symbol on the same timeframe.
 */
export function detectIfvg(all: Bar[], stepSec: number, now: number, htf: HtfSeries[], pair: Bar[], opt: IfvgOptions): IfvgResult {
  const bars = all.filter((b) => b.time + stepSec <= now)
  const setups: IfvgSetup[] = []
  if (bars.length < IFVG.volLen + 3) return { setups, liquidity: [] }

  const levels = liquidityLevels(bars)
  const gapsH = htfGaps(htf, bars[0].time, now)
  const usable = htf.some((h) => h.bars.length > 2)
  let nextLevel = 0
  let nextHtf = 0
  let open: LiqLevel[] = [] // known and not taken
  let live: HtfGap[] = [] // higher-timeframe gaps not traded through
  let gaps: Gap[] = [] // chart gaps no candle has closed through
  const last: Record<"high" | "low", { i: number; level: LiqLevel } | null> = { high: null, low: null }
  let cur: IfvgSetup | null = null

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    while (nextLevel < levels.length && levels[nextLevel].known <= i) {
      const l = levels[nextLevel++]
      // Only the newest session and previous-day levels count.
      if (l.kind !== "swing") open = open.filter((o) => o.label !== l.label)
      open.push(l)
    }
    while (nextHtf < gapsH.length && gapsH[nextHtf].formed <= b.time) live.push(gapsH[nextHtf++])

    // 1. the running setup: the stop is checked first when one candle touches both
    if (cur && (cur.status === "active" || cur.status === "tp1")) {
      const s = cur.dir === "short" ? -1 : 1
      const worst = s > 0 ? b.low : b.high
      const best = s > 0 ? b.high : b.low
      const reached = (p: number | null) => p != null && (best - p) * s >= 0
      if (cur.status === "active" && (worst - cur.sl) * s <= 0) cur.status = "stopped"
      else if (reached(cur.tp2)) cur.status = "tp2"
      else if (reached(cur.tp1)) cur.status = "tp1"
    }

    // 2. targets are the levels known before this candle; then this candle takes liquidity
    const before = open
    for (const side of ["high", "low"] as const) {
      const hit = open.filter((l) => l.side === side && (side === "high" ? b.high > l.price : b.low < l.price))
      if (!hit.length) continue
      for (const l of hit) l.swept = i
      const best = hit.reduce((m, l) => {
        const d = KIND_RANK[l.kind] - KIND_RANK[m.kind]
        return d > 0 || (d === 0 && (side === "high" ? l.price > m.price : l.price < m.price)) ? l : m
      })
      last[side] = { i, level: best }
    }
    open = open.filter((l) => l.swept == null)

    // 3. higher-timeframe gaps: tapped, or traded through and dropped
    live = live.filter((g) => {
      if (b.high >= g.bottom && b.low <= g.top) g.tap = i
      return g.dir === "bear" ? b.high < g.top : b.low > g.bottom
    })

    // 4. inversion
    const fired: IfvgSetup[] = []
    for (const dir of ["short", "long"] as const) {
      const sw = last[dir === "short" ? "high" : "low"]
      if (!sw || i - sw.i > IFVG.window) continue
      if (opt.bias !== "both" && opt.bias !== dir) continue
      const s = dir === "short" ? -1 : 1
      // the extreme since the sweep holds the stop; the leg into it holds the gap
      let ext = sw.i
      for (let k = sw.i; k <= i; k++) if (dir === "short" ? bars[k].high >= bars[ext].high : bars[k].low <= bars[ext].low) ext = k
      let from = ext
      for (let k = ext; k >= Math.max(0, ext - IFVG.leg); k--) if (dir === "short" ? bars[k].low < bars[from].low : bars[k].high > bars[from].high) from = k
      const g = gaps.filter((x) => x.dir === (dir === "short" ? "bull" : "bear") && x.mid >= from && x.mid <= ext).at(-1)
      if (!g) continue
      const edge = dir === "short" ? g.bottom : g.top
      if ((b.close - edge) * s <= 0) continue

      const sl = dir === "short" ? bars[ext].high : bars[ext].low
      const entry = b.close
      const risk = Math.abs(entry - sl)
      const space = 0.25 * atrAt(bars, i)
      const ladder: number[] = []
      for (const p of before.filter((l) => l.side === (dir === "short" ? "low" : "high") && (l.price - edge) * s > 0).map((l) => l.price).sort((x, y) => (x - y) * s)) {
        if (!ladder.length || Math.abs(p - ladder[ladder.length - 1]) >= space) ladder.push(p)
        if (ladder.length === 3) break
      }
      const [be, tp1, tp2] = ladder.length === 3 ? ladder : [null, ladder[0] ?? null, ladder[1] ?? null]
      if (tp1 != null && (entry - tp1) * s >= 0) continue // too late

      const tapped = live.filter((x) => x.dir === (dir === "short" ? "bear" : "bull") && x.tap >= Math.max(0, ext - IFVG.leg)).sort((x, y) => y.sec - x.sec)[0]
      const htfOk: Check = usable ? !!tapped : null
      if (opt.requireHtf && !htfOk) continue
      const smt = smtAtSweep(sw.level, pair, stepSec, bars[sw.i].time, b.time)
      if (opt.requireSmt && !smt) continue
      if (cur?.status === "active" && cur.dir === dir) continue // one setup per direction at a time

      let avg = 0
      for (let k = i - IFVG.volLen; k < i; k++) avg += (bars[k]?.volume ?? 0) / IFVG.volLen
      const volRatio = i >= IFVG.volLen && avg > 0 ? b.volume / avg : null
      const rr1 = tp1 != null && risk > 0 ? Math.abs(tp1 - entry) / risk : null
      fired.push({
        dir,
        time: b.time,
        closed: b.time + stepSec,
        entry,
        sl,
        slTime: bars[ext].time,
        be,
        tp1,
        tp2,
        gap: { top: g.top, bottom: g.bottom, time: bars[g.mid].time },
        sweep: { label: sw.level.label, price: sw.level.price, time: bars[sw.i].time },
        htfTf: tapped?.tf ?? null,
        volRatio,
        rr1,
        checks: {
          sweep: true,
          htf: htfOk,
          volume: volRatio == null ? null : volRatio > 1,
          ifvg: true,
          targets: tp1 != null && tp2 != null && rr1 != null && rr1 >= IFVG.minR,
          smt,
        },
        status: "active",
      })
    }
    for (const f of fired) {
      if (cur?.status === "active") cur.status = "replaced"
      setups.push(f)
      cur = f
      last[f.dir === "short" ? "high" : "low"] = null // the next one needs a new sweep
    }

    // 5. chart gaps: drop those this candle closed through, add the one it completes
    gaps = gaps.filter((g) => i - g.mid <= IFVG.leg + IFVG.window && (g.dir === "bull" ? b.close >= g.bottom : b.close <= g.top))
    if (i >= 2) {
      const a = bars[i - 2]
      const dir = b.low > a.high ? "bull" : b.high < a.low ? "bear" : null
      if (dir) {
        const top = dir === "bull" ? b.low : a.low
        const bottom = dir === "bull" ? a.high : b.high
        if (top - bottom >= IFVG.minGapAtr * atrAt(bars, i)) gaps.push({ dir, top, bottom, mid: i - 1 })
      }
    }
  }
  return { setups, liquidity: open.filter((l) => l.kind !== "swing") }
}
