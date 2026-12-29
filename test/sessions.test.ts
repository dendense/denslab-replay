import { describe, expect, it } from "vitest"
import { measureSessions, type SessionBox } from "../src/chart/drawings"
import { sessionOf } from "../src/lib/time"

const def = (from: number, to: number, label: string): SessionBox => ({ from, to, color: "x", stroke: "y", label })
const bar = (time: number, high: number, low: number) => ({ time, high, low })

describe("measureSessions", () => {
  const bars = [bar(0, 10, 8), bar(60, 12, 9), bar(120, 11, 7), bar(180, 15, 13), bar(240, 14, 12)]

  it("sizes each box to the high and low of its own bars", () => {
    const [a, b] = measureSessions([def(0, 180, "Asia"), def(180, 600, "London")], bars, 60)
    expect([a.high, a.low, a.end]).toEqual([12, 7, 180])
    expect([b.high, b.low]).toEqual([15, 12])
  })

  it("ends a forming session at the end of its last bar", () => {
    const [b] = measureSessions([def(180, 600, "London")], bars, 60)
    expect(b.end).toBe(300)
  })

  it("leaves out sessions with no bars", () => {
    expect(measureSessions([def(1000, 2000, "New York")], bars, 60)).toEqual([])
  })
})

describe("sessionOf", () => {
  const wib = (hm: string) => Date.parse(`2026-12-29T${hm}:00+07:00`) / 1000

  it("opens Asia 07:00, London 14:00 and New York 20:30 WIB", () => {
    expect(["06:59", "07:00", "13:59", "14:00", "20:29", "20:30", "23:59"].map((t) => sessionOf(wib(t)))).toEqual(["Off", "Asia", "Asia", "London", "London", "New York", "New York"])
  })
})
