import { describe, expect, it } from "vitest"
import * as broker from "@/replay/broker"
import { tradesCsv } from "@/lib/exportCsv"
import type { Bar } from "@/lib/api"

const bar = (time: number, close: number, spread: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 0, spread })
const mt5: broker.SymbolSpec = { digits: 2, contractSize: 100, spreadPoints: null }
const manual: broker.SymbolSpec = { ...mt5, spreadPoints: 30 }

describe("spread assumption on trades", () => {
  it("records MT5 bar spread at entry and exit", () => {
    let acc = broker.place(broker.newAccount(), { side: "buy", type: "market", lots: 1 }, bar(0, 100, 20), 60, mt5)
    acc = broker.closePosition(acc, "1", bar(60, 101, 25), 120, mt5)
    expect(acc.positions[0]).toMatchObject({ spreadSrc: "mt5", spreadIn: 20, spreadOut: 25 })
  })

  it("records the manual value, and marks a mode change mid-trade as mixed", () => {
    let acc = broker.place(broker.newAccount(), { side: "sell", type: "market", lots: 1 }, bar(0, 100, 20), 60, manual)
    expect(acc.positions[0]).toMatchObject({ spreadSrc: "manual", spreadIn: 30 })
    acc = broker.closePosition(acc, "1", bar(60, 99, 22), 120, mt5)
    expect(acc.positions[0]).toMatchObject({ spreadSrc: "mixed", spreadOut: 22 })
  })

  it("exports closed trades with spread columns", () => {
    let acc = broker.place(broker.newAccount(), { side: "buy", type: "market", lots: 1, note: 'a, "b"' }, bar(0, 100, 20), 60, manual)
    acc = broker.place(acc, { side: "buy", type: "limit", lots: 1, price: 90 }, bar(0, 100, 20), 60, manual) // pending: skipped
    acc = broker.closePosition(acc, "1", bar(60, 101, 25), 120, manual)
    const [head, row, end] = tradesCsv(acc.positions, "XAUUSD", 2).split("\n")
    expect(head).toContain("spread_source,spread_entry_pts,spread_exit_pts")
    expect(row).toContain(",manual,30,30,")
    expect(row.endsWith('"a, ""b"""')).toBe(true)
    expect(end).toBe("")
  })
})
