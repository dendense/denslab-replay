import { describe, expect, it } from "vitest"
import { fromMarketSecs, marketSecs, TimeIndex } from "../src/chart/geometry"

const T = (iso: string) => Date.parse(iso) / 1000

describe("market time", () => {
  it("skips the weekend", () => {
    // Fri 21:00 → Mon 01:00 is 1h before the close + 3h after Sun 22:00
    expect(marketSecs(T("2026-12-07T01:00:00Z")) - marketSecs(T("2026-12-04T21:00:00Z"))).toBe(4 * 3600)
    expect(marketSecs(T("2026-12-05T12:00:00Z"))).toBe(marketSecs(T("2026-12-04T22:00:00Z")))
  })

  it("round-trips open times", () => {
    for (const iso of ["2026-12-07T00:00:00Z", "2026-12-04T21:59:00Z", "2026-12-06T22:00:00Z", "2020-01-02T03:15:00Z"]) {
      expect(fromMarketSecs(marketSecs(T(iso)))).toBe(T(iso))
    }
  })
})

describe("TimeIndex", () => {
  it("extrapolates before the first bar across a weekend in market time", () => {
    const idx = new TimeIndex()
    const first = T("2026-12-07T00:00:00Z") // Monday
    idx.set([first, first + 60, first + 120], 60)
    // Friday 21:00 is 1h before the close, and Sun 22:00 → Mon 00:00 adds 2h: 3h of M1 bars
    const fri = T("2026-12-04T21:00:00Z")
    expect(idx.toLogical(fri)).toBe(-3 * 60)
    expect(idx.toTime(idx.toLogical(fri))).toBe(fri)
  })

  it("is exact on loaded bars", () => {
    const idx = new TimeIndex()
    const ts = [T("2026-12-04T20:00:00Z"), T("2026-12-04T21:00:00Z"), T("2026-12-06T23:00:00Z"), T("2026-12-07T00:00:00Z")]
    idx.set(ts, 3600)
    ts.forEach((t, i) => expect(idx.toLogical(t)).toBe(i))
    expect(idx.toLogical(T("2026-12-07T02:00:00Z"))).toBe(5)
  })
})
