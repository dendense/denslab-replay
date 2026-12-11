import { describe, expect, it } from "vitest"
import * as broker from "@/replay/broker"
import { advance, liveSegment } from "@/replay/paper"
import type { Bar } from "@/lib/api"

const spec: broker.SymbolSpec = { digits: 2, contractSize: 100, spreadPoints: 0 }
const bar = (time: number, open: number, high: number, low: number, close: number): Bar => ({ time, open, high, low, close, volume: 0, spread: 0 })

describe("live paper trading", () => {
  it("takes only the movement since the last poll of the same bar", () => {
    const prev = { time: 60, high: 105, low: 95, close: 100 }
    // no new extreme: the segment runs between the two closes
    expect(liveSegment(prev, bar(60, 99, 105, 95, 102))).toMatchObject({ open: 100, high: 102, low: 100, close: 102 })
    // new high since the last poll
    expect(liveSegment(prev, bar(60, 99, 107, 95, 103))).toMatchObject({ open: 100, high: 107, low: 100 })
    expect(liveSegment(prev, bar(60, 99, 105, 95, 100))).toBeNull()
    expect(liveSegment(prev, bar(0, 1, 1, 1, 1))).toBeNull()
    expect(liveSegment(prev, bar(120, 100, 101, 99, 100))?.open).toBe(100)
  })

  it("does not stop out a trade on the part of the bar before it was placed", () => {
    // the bar already dipped to 95; we buy at 100 with the stop at 97
    let st = advance({ acc: broker.newAccount(), seen: null }, [bar(60, 100, 101, 95, 100)], spec)
    st = { ...st, acc: broker.place(st.acc, { side: "buy", type: "market", lots: 1, sl: 97, tp: 104 }, bar(60, 100, 101, 95, 100), 70, spec) }
    st = advance(st, [bar(60, 100, 101, 95, 101)], spec)
    expect(st.acc.positions[0].status).toBe("open")
    // then price rises to the target on the next bar
    st = advance(st, [bar(60, 100, 101, 95, 101), bar(120, 101, 104.5, 100.5, 104)], spec)
    expect(st.acc.positions[0]).toMatchObject({ status: "closed", reason: "tp", pnl: 400 })
    expect(st.seen?.time).toBe(120)
  })

  it("catches up on bars missed while the app was closed", () => {
    let st = advance({ acc: broker.newAccount(), seen: null }, [bar(0, 100, 100, 100, 100)], spec)
    st = { ...st, acc: broker.place(st.acc, { side: "sell", type: "market", lots: 1, sl: 103, tp: 95 }, bar(0, 100, 100, 100, 100), 10, spec) }
    st = advance(st, [bar(60, 100, 101, 99, 100), bar(120, 100, 104, 99, 103)], spec)
    expect(st.acc.positions[0]).toMatchObject({ status: "closed", reason: "sl" })
  })
})
