import { describe, expect, it } from "vitest"
import * as broker from "@/replay/broker"
import type { Bar } from "@/lib/api"

const spec: broker.SymbolSpec = { digits: 2, contractSize: 100, spreadPoints: 0 }
const bar = (time: number, open: number, high: number, low: number, close: number, spread = 0): Bar => ({ time, open, high, low, close, volume: 0, spread })

describe("broker", () => {
  it("fills a market buy at the ask and hits TP for 2R", () => {
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "buy", type: "market", lots: 1, sl: 99, tp: 102 }, bar(0, 100, 100, 100, 100), 60, spec)
    expect(acc.positions[0].status).toBe("open")
    expect(acc.positions[0].riskUsd).toBe(100)
    acc = broker.processBar(acc, bar(60, 100, 102.5, 99.5, 102), 120, spec).acc
    const p = acc.positions[0]
    expect(p.reason).toBe("tp")
    expect(p.pnl).toBe(200)
    expect(acc.balance).toBe(10200)
  })

  it("walks a bearish bar O→H→L→C so SL before TP for a short when high comes first", () => {
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "sell", type: "market", lots: 1, sl: 101, tp: 98 }, bar(0, 100, 100, 100, 100), 60, spec)
    // bearish bar: goes to 101.5 first (stop), then 97 (target would have hit later)
    acc = broker.processBar(acc, bar(60, 100, 101.5, 97, 98.5), 120, spec).acc
    expect(acc.positions[0].reason).toBe("sl")
    expect(acc.positions[0].pnl).toBe(-100)
  })

  it("fills a buy limit only after price trades down to it, then checks stops from the fill", () => {
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "buy", type: "limit", lots: 1, price: 99, sl: 98, tp: 101 }, bar(0, 100, 100, 100, 100), 60, spec)
    acc = broker.processBar(acc, bar(60, 100, 100.5, 99.5, 100.2), 120, spec).acc
    expect(acc.positions[0].status).toBe("pending")
    // bullish bar O→L→H→C: down to 98.9 (fills at 99), up to 101.2 (TP)
    acc = broker.processBar(acc, bar(120, 99.5, 101.2, 98.9, 101), 180, spec).acc
    expect(acc.positions[0].status).toBe("closed")
    expect(acc.positions[0].reason).toBe("tp")
    expect(acc.positions[0].entry).toBe(99)
  })

  it("does not stop out a buy stop on the part of the bar before the fill", () => {
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "buy", type: "stop", lots: 1, price: 101, sl: 100.5 }, bar(0, 100, 100, 100, 100), 60, spec)
    // bullish: O 100 → L 100.2 → H 101.4 → C 101.3. Fill at 101; the low before it must not hit the 100.5 stop.
    acc = broker.processBar(acc, bar(60, 100.3, 101.4, 100.2, 101.3), 120, spec).acc
    expect(acc.positions[0].status).toBe("open")
  })

  it("gaps through a stop fill at the open", () => {
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "buy", type: "market", lots: 1, sl: 99 }, bar(0, 100, 100, 100, 100), 60, spec)
    acc = broker.processBar(acc, bar(60, 98, 98.5, 97.5, 98.2), 120, spec).acc
    expect(acc.positions[0].closePrice).toBe(98)
    expect(acc.positions[0].pnl).toBe(-200)
  })

  it("charges the spread on buys", () => {
    const s = { ...spec, spreadPoints: 30 } // 0.30
    let acc = broker.newAccount(10000)
    acc = broker.place(acc, { side: "buy", type: "market", lots: 1 }, bar(0, 100, 100, 100, 100), 60, s)
    expect(acc.positions[0].entry).toBeCloseTo(100.3)
    acc = broker.closePosition(acc, "1", bar(60, 100, 100, 100, 100), 120, s)
    expect(acc.positions[0].pnl).toBeCloseTo(-30)
  })

  it("sizes lots from risk", () => {
    expect(broker.lotsForRisk(100, 2000, 1990, { digits: 3, contractSize: 100, spreadPoints: 0 })).toBe(0.1)
  })

  it("computes stats", () => {
    let acc = broker.newAccount(1000)
    acc = broker.place(acc, { side: "buy", type: "market", lots: 1, sl: 99, tp: 102 }, bar(0, 100, 100, 100, 100), 60, spec)
    acc = broker.processBar(acc, bar(60, 100, 102.5, 99.5, 102), 120, spec).acc
    acc = broker.place(acc, { side: "buy", type: "market", lots: 1, sl: 99, tp: 102 }, bar(120, 100, 100, 100, 100), 180, spec)
    acc = broker.processBar(acc, bar(180, 100, 100.2, 98, 98.5), 240, spec).acc
    const st = broker.stats(acc)
    expect(st.trades).toBe(2)
    expect(st.winRate).toBe(0.5)
    expect(st.net).toBe(100)
    expect(st.profitFactor).toBe(2)
    expect(st.avgR).toBe(0.5)
  })
})
