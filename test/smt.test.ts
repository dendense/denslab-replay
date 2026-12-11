import { describe, expect, it } from "vitest"
import { detectSmt, pivots } from "@/replay/smt"
import { resample, floorTf } from "@/lib/time"
import type { Bar } from "@/lib/api"

const mk = (highs: number[], lows?: number[]): Bar[] =>
  highs.map((h, i) => ({ time: i * 900, open: h - 1, high: h, low: lows ? lows[i] : h - 2, close: h - 0.5, volume: 1, spread: 0 }))

describe("pivots", () => {
  it("finds fractal highs confirmed on both sides", () => {
    const p = pivots(mk([1, 2, 5, 2, 1, 3, 7, 3, 1]), 2).filter((x) => x.kind === "high")
    expect(p.map((x) => x.price)).toEqual([5, 7])
  })
})

describe("detectSmt", () => {
  it("flags bearish SMT when A makes a higher high and B a lower high", () => {
    const a = mk([1, 2, 5, 2, 1, 3, 7, 3, 1, 1])
    const b = mk([1, 2, 6, 2, 1, 3, 4, 3, 1, 1])
    const s = detectSmt(a, b, 900, 2)
    expect(s.length).toBe(1)
    expect(s[0].kind).toBe("bearish")
    expect(s[0].leader).toBe("a")
  })

  it("flags bullish SMT when B makes a lower low and A a higher low", () => {
    const highs = [9, 9, 9, 9, 9, 9, 9, 9, 9, 9]
    const a = mk(highs, [5, 4, 1, 4, 5, 4, 2, 4, 5, 5])
    const b = mk(highs, [5, 4, 2, 4, 5, 4, 1, 4, 5, 5])
    const s = detectSmt(a, b, 900, 2).filter((x) => x.kind === "bullish")
    expect(s.length).toBe(1)
    expect(s[0].leader).toBe("b")
  })

  it("stays quiet when both symbols agree", () => {
    const a = mk([1, 2, 5, 2, 1, 3, 7, 3, 1, 1])
    expect(detectSmt(a, a, 900, 2).length).toBe(0)
  })
})

describe("resample", () => {
  it("aggregates M15 into H1", () => {
    const bars: Bar[] = [0, 1, 2, 3, 4].map((i) => ({ time: 3600 + i * 900, open: i, high: i + 2, low: i - 1, close: i + 1, volume: 10, spread: 1 }))
    const h = resample(bars, "H1")
    expect(h.length).toBe(2)
    expect(h[0]).toMatchObject({ time: 3600, open: 0, high: 5, low: -1, close: 4, volume: 40 })
    expect(h[1].time).toBe(7200)
    expect(floorTf(86400 + 5000, "D1")).toBe(86400)
  })
})
