import { describe, expect, it } from "vitest"
import { ema, fvgs, macd, rsi } from "@/lib/indicators"
import type { Bar } from "@/lib/api"

const bar = (i: number, o: number, h: number, l: number, c: number): Bar => ({ time: i * 900, open: o, high: h, low: l, close: c, volume: 0, spread: 0 })
const line = (closes: number[]) => closes.map((c, i) => bar(i, c, c, c, c))

describe("ema", () => {
  it("seeds with the SMA and then smooths", () => {
    const e = ema([1, 2, 3, 4, 5], 3)
    expect(e.slice(0, 2)).toEqual([null, null])
    expect(e[2]).toBe(2)
    expect(e[3]).toBe(3) // 4*0.5 + 2*0.5
    expect(e[4]).toBe(4)
  })
})

describe("rsi", () => {
  it("is 100 on a straight rise and stays in 0..100", () => {
    expect(rsi(line([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])).at(-1)!.value).toBe(100)
    const r = rsi(line(Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 5)))
    expect(r.every((p) => p.value >= 0 && p.value <= 100)).toBe(true)
  })
})

describe("macd", () => {
  it("returns aligned line, signal and histogram", () => {
    const m = macd(line(Array.from({ length: 80 }, (_, i) => 100 + i * 0.5)))
    expect(m.macd.length).toBe(80 - 25)
    expect(m.signal.length).toBe(80 - 25 - 8)
    const last = m.hist.at(-1)!.value
    expect(last).toBeCloseTo(m.macd.at(-1)!.value - m.signal.at(-1)!.value)
  })
})

describe("fvgs", () => {
  // c1 high 10, c3 low 12 → bullish gap 10..12
  const bars = [bar(0, 9, 10, 8, 9.5), bar(1, 9.5, 13, 9.5, 12.8), bar(2, 12.8, 14, 12, 13.5), bar(3, 13.5, 14.5, 12.5, 14)]

  it("finds a bullish gap once the third candle has closed", () => {
    const z = fvgs(bars, 900, 4 * 900)
    expect(z).toEqual([{ dir: "bull", bottom: 10, top: 12, time: 900, formed: 2700 }])
  })

  it("does not see a gap before its third candle closes (no look-ahead)", () => {
    expect(fvgs(bars, 900, 2 * 900 + 600)).toEqual([])
  })

  it("drops a gap once price trades through it", () => {
    const filled = [...bars, bar(4, 14, 14, 9.9, 10.5)]
    expect(fvgs(filled, 900, 5 * 900)).toEqual([])
  })

  it("hides gaps thinner than the ATR threshold", () => {
    // gap 2.0; ATR over bars 1..2 ≈ (3.5 + 2) / 2 = 2.75
    expect(fvgs(bars, 900, 4 * 900, [], 12, 0.5).length).toBe(1) // 2.0 ≥ 1.375
    expect(fvgs(bars, 900, 4 * 900, [], 12, 1).length).toBe(0) // 2.0 < 2.75
    expect(fvgs(bars, 900, 4 * 900, [], 12, 0).length).toBe(1)
  })

  it("uses finer fill bars only after the gap formed", () => {
    const fine = [{ ...bar(0, 0, 0, 0, 0), time: 2000, low: 9 }, { ...bar(0, 0, 0, 0, 0), time: 3000, low: 11, high: 13 }]
    expect(fvgs(bars, 900, 4 * 900, fine).length).toBe(1)
  })
})
