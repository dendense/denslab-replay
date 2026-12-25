import { describe, expect, it } from "vitest"
import { detectIfvg, liquidityLevels, type HtfSeries, type IfvgOptions } from "@/lib/ifvg"
import { resample } from "@/lib/time"
import type { Bar } from "@/lib/api"

const STEP = 300
const T0 = Date.UTC(2026, 0, 6, 15) / 1000 // Tuesday 15:00 UTC, after the London window
const OPT: IfvgOptions = { requireHtf: false, requireSmt: false, bias: "both" }

type Ohlc = [number, number, number, number]
const make = (rows: Ohlc[], vol: (i: number) => number = () => 100): Bar[] =>
  rows.map(([open, high, low, close], i) => ({ time: T0 + i * STEP, open, high, low, close, volume: vol(i), spread: 0 }))

/** Straight walk through the given closes, 1.1 of wick on each side, so it leaves no gaps. */
const walk = (from: number, closes: number[]): Ohlc[] => {
  let o = from
  return closes.map((c) => { const r: Ohlc = [o, Math.max(o, c) + 1.1, Math.min(o, c) - 1.1, c]; o = c; return r })
}

// Lows at 89.3 and 85.3 (targets), a swing high at 104.7, then a run with a gap that takes it and fails.
const base: Ohlc[] = [
  ...walk(96, [95, 93, 91, 89, 87, 86.4, 88, 90, 92, 94, 96, 98]),
  ...walk(98, [97, 95, 93, 91, 90.4, 92, 94, 96, 98, 100]),
  ...walk(100, [102, 103.6, 102, 100, 99, 98, 97, 97.5]),
]
const upLeg: Ohlc[] = [
  [97.5, 98.5, 97.2, 98.4],
  [98.4, 102.6, 98.3, 102.4], // impulse: gap 98.5 – 101.5
  [102.4, 103.2, 101.5, 103],
  [103, 105, 102.8, 103.4], // takes the 104.7 high, wick 105
]
const fail: Ohlc[] = [
  [103.4, 103.6, 101.8, 102],
  [102, 102.2, 98, 98.2], // closes below 98.5: inversion
]
const shortRows = [...base, ...upLeg, ...fail]
const end = (b: Bar[]) => b[b.length - 1].time + STEP
const run = (b: Bar[], o = OPT, htf: HtfSeries[] = [], pair: Bar[] = [], now = end(b)) => detectIfvg(b, STEP, now, htf, pair, o).setups
const mirror = (b: Bar[]) => b.map((x) => ({ ...x, open: 200 - x.open, high: 200 - x.low, low: 200 - x.high, close: 200 - x.close }))

describe("detectIfvg", () => {
  const bars = make(shortRows, (i) => (i === shortRows.length - 1 ? 180 : 100))

  it("prints a short after sweep, gap and inversion, with its levels", () => {
    const s = run(bars)
    expect(s.length).toBe(1)
    expect(s[0]).toMatchObject({ dir: "short", entry: 98.2, sl: 105, status: "active", gap: { top: 101.5, bottom: 98.5 }, sweep: { label: "Swing high" } })
    expect(s[0].sweep.price).toBeCloseTo(104.7)
    expect(s[0].tp1).toBeCloseTo(89.3)
    expect(s[0].tp2).toBeCloseTo(85.3)
    expect(s[0].checks).toEqual({ sweep: true, htf: null, volume: true, ifvg: true, targets: true, smt: null })
    expect(s[0].volRatio).toBeCloseTo(1.8)
  })

  it("mirrors to a long", () => {
    const s = run(mirror(bars))
    expect(s.length).toBe(1)
    expect(s[0]).toMatchObject({ dir: "long", sl: 95, status: "active" })
  })

  it("waits for the inversion candle to close", () => {
    expect(run(bars, OPT, [], [], end(bars) - 1)).toEqual([])
  })

  it("needs the sweep", () => {
    const noSweep = shortRows.map((r) => [r[0], Math.min(r[1], 104.6), r[2], r[3]] as Ohlc)
    noSweep[base.length - 7] = base[base.length - 7] // keep the swing high itself
    expect(run(make(noSweep))).toEqual([])
  })

  it("needs the inversion within 15 candles of the sweep", () => {
    const pause: Ohlc[] = Array.from({ length: 16 }, () => [102, 102.3, 101.7, 102])
    expect(run(make([...base, ...upLeg, fail[0], ...pause, fail[1]]))).toEqual([])
    expect(run(make([...base, ...upLeg, fail[0], ...pause.slice(0, 13), fail[1]])).length).toBe(1)
  })

  it("skips an inversion that already closed past TP1", () => {
    expect(run(make([...base, ...upLeg, fail[0], [102, 102.2, 88, 88.5]]))).toEqual([])
  })

  it("marks weak volume and respects the bias filter", () => {
    expect(run(make(shortRows, (i) => (i === shortRows.length - 1 ? 60 : 100)))[0].checks.volume).toBe(false)
    expect(run(bars, { ...OPT, bias: "long" })).toEqual([])
  })

  it("tracks the result: stop, TP1, then TP2", () => {
    const more = (rows: Ohlc[]) => run(make([...shortRows, ...rows]))[0].status
    expect(more([[98.2, 105.5, 98, 104]])).toBe("stopped")
    expect(more([[98.2, 98.5, 89, 90.5]])).toBe("tp1")
    expect(more([[98.2, 98.5, 89, 90.5], [90.5, 91, 85, 86.5]])).toBe("tp2")
    expect(more([[98.2, 105.5, 88, 95]])).toBe("stopped") // both touched: the stop counts
  })

  it("checks HTF delivery against an open gap in the trade direction", () => {
    const h = (i: number, high: number, low: number): Bar => ({ time: T0 - (4 - i) * 900, open: low, high, low, close: high, volume: 1, spread: 0 })
    // bearish M15 gap 104.5 – 108, tapped by the 105 wick
    const htf: HtfSeries[] = [{ tf: "M15", sec: 900, bars: [h(0, 110, 108), h(1, 108, 104), h(2, 104.5, 100)] }]
    const req = { ...OPT, requireHtf: true }
    expect(run(bars, req, htf)[0]).toMatchObject({ htfTf: "M15", checks: { htf: true } })
    const far: HtfSeries[] = [{ tf: "M15", sec: 900, bars: [h(0, 120, 118), h(1, 118, 112), h(2, 113, 110)] }]
    expect(run(bars, req, far)).toEqual([])
    expect(run(bars, OPT, far)[0].checks.htf).toBe(false)
  })

  it("checks SMT at the swept level", () => {
    // The pair starts earlier so it covers the level, and stays under its own high.
    const weak = bars.map((b, i) => (i >= base.length ? { ...b, high: Math.min(b.high, 103) } : b))
    expect(run(bars, OPT, [], weak)[0].checks.smt).toBe(true)
    expect(run(bars, OPT, [], bars)[0].checks.smt).toBe(false)
    expect(run(bars, { ...OPT, requireSmt: true }, [], bars)).toEqual([])
  })
})

describe("liquidityLevels", () => {
  it("names finished sessions and the previous day, once they are over", () => {
    const start = Date.UTC(2026, 0, 6) / 1000
    const bars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ time: start + i * 3600, open: 100, high: 100 + (i === 3 ? 9 : i === 10 ? 7 : 1), low: 99, close: 100, volume: 1, spread: 0 }))
    const by = (l: string) => liquidityLevels(bars).find((x) => x.label === l)
    expect(by("ASIA.H")).toMatchObject({ price: 109, known: 8 })
    expect(by("LON.H")).toMatchObject({ price: 107, known: 15 })
    expect(by("PDH")).toBeUndefined() // the first day in the data may be cut off
  })
})

describe("no look-ahead", () => {
  it("finds the same setups bar by bar as over the whole series", () => {
    let seed = 7
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const series = (scale: number) => {
      let p = 4000
      return Array.from({ length: 1500 }, (_, i): Bar => {
        const o = p
        const c = o + (rnd() - 0.5) * scale * (rnd() < 0.1 ? 5 : 1)
        p = c
        return { time: T0 + i * STEP, open: o, high: Math.max(o, c) + rnd() * scale * 0.2, low: Math.min(o, c) - rnd() * scale * 0.2, close: c, volume: 50 + rnd() * 100, spread: 0 }
      })
    }
    const bars = series(6)
    const pair = series(5)
    const htf = (["M15", "M30", "H1", "H4"] as const).map((tf, k) => ({ tf, sec: [900, 1800, 3600, 14400][k], bars: resample(bars, tf) }))
    const strip = (s: ReturnType<typeof run>) => s.map(({ status: _s, ...x }) => x)
    const full = run(bars, { ...OPT, requireHtf: true }, htf, pair)
    expect(full.length).toBeGreaterThan(5)
    for (let n = 100; n <= bars.length; n += 7) {
      const now = bars[n - 1].time + STEP
      expect(strip(run(bars, { ...OPT, requireHtf: true }, htf, pair, now))).toEqual(strip(full.filter((s) => s.closed <= now)))
    }
  }, 60000)
})
