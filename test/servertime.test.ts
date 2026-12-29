import { describe, expect, it } from "vitest"
// @ts-expect-error plain JS server module
import { offsetAt, rollUp, toUtc, usDst } from "../server/mt5.mjs"

const at = (iso: string) => Date.parse(iso + "Z") / 1000

describe("MT5 server time", () => {
  it("switches US daylight saving on the second Sunday of March and first Sunday of November", () => {
    expect(usDst(at("2026-03-08T06:59:00"))).toBe(false)
    expect(usDst(at("2026-03-08T07:00:00"))).toBe(true)
    expect(usDst(at("2026-11-01T05:59:00"))).toBe(true)
    expect(usDst(at("2026-11-01T06:00:00"))).toBe(false)
  })

  it("converts a GMT+2/+3 server clock to UTC in winter and summer", () => {
    expect(toUtc(at("2026-01-12T12:00:00"), 2, "us")).toBe(at("2026-01-12T10:00:00"))
    expect(toUtc(at("2026-07-06T13:00:00"), 2, "us")).toBe(at("2026-07-06T10:00:00"))
    expect(offsetAt(at("2026-07-06T10:00:00"), 2, "none")).toBe(7200)
  })

  it("builds UTC days from hourly rows", () => {
    const day = at("2026-12-14T00:00:00")
    const rows = [[day - 3600, 1, 2, 0.5, 1.5, 10, 30], [day, 2, 3, 1, 2.5, 5, 20], [day + 3600, 2.5, 4, 2, 3, 7, 40]]
    expect(rollUp(rows, 86400)).toEqual([[day - 86400, 1, 2, 0.5, 1.5, 10, 30], [day, 2, 4, 1, 3, 12, 20]])
  })
})
