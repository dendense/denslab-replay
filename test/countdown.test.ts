import { describe, expect, it } from "vitest"
import { candleRemaining, fmtCountdown } from "@/chart/countdown"

describe("candle countdown", () => {
  it("formats m:ss under an hour and h:mm:ss above", () => {
    expect(fmtCountdown(272)).toBe("04:32")
    expect(fmtCountdown(3 * 3600 + 5 * 60 + 9)).toBe("3:05:09")
    expect(fmtCountdown(-4)).toBe("00:00")
  })

  it("counts to the close of the forming candle", () => {
    expect(candleRemaining(900, 900, 900 + 600)).toBe(300) // M15 opened 10 min ago
    expect(candleRemaining(0, 86400, 3600)).toBe(82800) // D1
  })

  it("hides when the last candle already closed (market shut)", () => {
    expect(candleRemaining(900, 900, 1800)).toBeNull()
    expect(candleRemaining(900, 900, 5000)).toBeNull()
    expect(candleRemaining(undefined, 900, 0)).toBeNull()
  })
})
