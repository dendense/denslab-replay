// Simulated broker for replay. Bars carry bid prices (MT5 charts are bid); ask = bid + spread.
// Each bar is walked as a price path: bullish O→L→H→C, bearish O→H→L→C. Pending orders,
// stop loss and take profit are checked along that path in order, so a bar that touches both
// SL and TP resolves by which side the path reaches first.
import type { Bar } from "@/lib/api"
import { sessionOf, type SessionName } from "@/lib/time"

export type Side = "buy" | "sell"
export type OrderType = "market" | "limit" | "stop"

export interface Position {
  id: string
  side: Side
  type: OrderType
  lots: number
  entry: number // requested price for pending, fill price once open
  sl: number | null
  tp: number | null
  status: "pending" | "open" | "closed" | "cancelled"
  placedAt: number
  openTime?: number
  closeTime?: number
  closePrice?: number
  pnl?: number
  reason?: "sl" | "tp" | "manual" | "end"
  riskUsd?: number // initial risk at SL, for R multiple
  session?: SessionName
  note?: string
  /** Spread assumption: "mt5" = the spread stored with each MT5 bar, "manual" = the fixed value in Settings. */
  spreadSrc?: SpreadSource
  spreadIn?: number // points, at the fill
  spreadOut?: number // points, at the exit
}

/** "mixed": the Settings spread mode changed while the trade was open. */
export type SpreadSource = "mt5" | "manual" | "mixed"

export interface AccountState {
  startBalance: number
  balance: number
  positions: Position[]
  nextId: number
}

export interface SymbolSpec {
  digits: number
  contractSize: number
  /** Fixed spread in points. null = use the spread stored with each bar. */
  spreadPoints: number | null
}

export const newAccount = (balance = 10000): AccountState => ({ startBalance: balance, balance, positions: [], nextId: 1 })

const point = (spec: SymbolSpec) => 10 ** -spec.digits
export const spreadPts = (spec: SymbolSpec, bar: Bar) => spec.spreadPoints ?? bar.spread
export const spreadSrcOf = (spec: SymbolSpec): SpreadSource => (spec.spreadPoints == null ? "mt5" : "manual")
export const spreadOf = (spec: SymbolSpec, bar: Bar) => spreadPts(spec, bar) * point(spec)
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d

export function pnlOf(p: Pick<Position, "side" | "entry" | "lots">, exit: number, spec: SymbolSpec) {
  return (p.side === "buy" ? exit - p.entry : p.entry - exit) * p.lots * spec.contractSize
}

/** Lots so that a stop at `sl` loses `riskUsd`. Rounded down to 0.01. */
export function lotsForRisk(riskUsd: number, entry: number, sl: number, spec: SymbolSpec) {
  const dist = Math.abs(entry - sl)
  if (!dist) return 0
  return Math.max(0.01, Math.floor((riskUsd / (dist * spec.contractSize)) * 100) / 100)
}

function pathOf(bar: Bar): number[] {
  return bar.close >= bar.open ? [bar.open, bar.low, bar.high, bar.close] : [bar.open, bar.high, bar.low, bar.close]
}

export interface PlaceArgs {
  side: Side
  type: OrderType
  lots: number
  price?: number // for limit/stop
  sl?: number | null
  tp?: number | null
  note?: string
}

/** Place an order at the close of `bar` (the replay cursor). Market orders fill immediately. */
export function place(acc: AccountState, args: PlaceArgs, bar: Bar, cursor: number, spec: SymbolSpec): AccountState {
  const sp = spreadOf(spec, bar)
  const bid = bar.close
  const ask = bid + sp
  const id = String(acc.nextId)
  const base = { id, side: args.side, lots: round(args.lots, 2), sl: args.sl ?? null, tp: args.tp ?? null, placedAt: cursor, note: args.note }
  let pos: Position
  if (args.type === "market") {
    const entry = args.side === "buy" ? ask : bid
    pos = { ...base, type: "market", entry, status: "open", openTime: cursor, session: sessionOf(cursor), spreadSrc: spreadSrcOf(spec), spreadIn: spreadPts(spec, bar) }
    pos.riskUsd = pos.sl != null ? Math.abs(pnlOf(pos, pos.sl, spec)) : undefined
  } else {
    pos = { ...base, type: args.type, entry: args.price!, status: "pending" }
  }
  return { ...acc, positions: [...acc.positions, pos], nextId: acc.nextId + 1 }
}

function close(p: Position, price: number, time: number, reason: Position["reason"], spec: SymbolSpec, bar: Bar): Position {
  return { ...p, status: "closed", closePrice: price, closeTime: time, reason, pnl: round(pnlOf(p, price, spec), 2), spreadOut: spreadPts(spec, bar), spreadSrc: p.spreadSrc && p.spreadSrc !== spreadSrcOf(spec) ? "mixed" : p.spreadSrc }
}

/**
 * Walk one bar (time = bar open, closes at barEnd) through the account.
 * Returns the new account and the positions whose state changed.
 */
export function processBar(acc: AccountState, bar: Bar, barEnd: number, spec: SymbolSpec): { acc: AccountState; events: Position[] } {
  if (!acc.positions.some((p) => p.status === "pending" || p.status === "open")) return { acc, events: [] }
  const sp = spreadOf(spec, bar)
  const path = pathOf(bar)
  const events: Position[] = []
  let balance = acc.balance
  const positions = acc.positions.map((p) => {
    if (p.status !== "pending" && p.status !== "open") return p
    let cur = p
    const wasOpen = p.status === "open"
    for (let i = 1; i < path.length; i++) {
      let a = path[i - 1]
      const b = path[i]
      let lo = Math.min(a, b)
      let hi = Math.max(a, b)
      let filledHere = false
      // Buy fills and sell exits trade on the ask; sell fills and buy exits trade on the bid.
      if (cur.status === "pending") {
        const px = cur.side === "buy" ? cur.entry - sp : cur.entry // bid level that makes ask = entry
        const hit = px >= lo && px <= hi
        const fillAtOpen = i === 1 && (
          (cur.type === "limit" && (cur.side === "buy" ? a + sp <= cur.entry : a >= cur.entry)) ||
          (cur.type === "stop" && (cur.side === "buy" ? a + sp >= cur.entry : a <= cur.entry))
        )
        if (fillAtOpen || hit) {
          // A gap through the level fills at the open price, like a real stop/limit would.
          const entry = fillAtOpen ? (cur.side === "buy" ? a + sp : a) : cur.entry
          cur = { ...cur, status: "open", entry, openTime: bar.time, session: sessionOf(bar.time), spreadSrc: spreadSrcOf(spec), spreadIn: spreadPts(spec, bar) }
          cur.riskUsd = cur.sl != null ? Math.abs(pnlOf(cur, cur.sl, spec)) : undefined
          events.push(cur)
          filledHere = true
          // The rest of this segment starts at the fill, so SL/TP only see price after it.
          if (!fillAtOpen) {
            a = px
            lo = Math.min(a, b)
            hi = Math.max(a, b)
          }
        }
      }
      if (cur.status === "open") {
        const exitPx = (bidLevel: number) => (cur.side === "buy" ? bidLevel : bidLevel + sp)
        const lvl = (price: number) => (cur.side === "buy" ? price : price - sp) // as a bid level
        const checks: { price: number; reason: "sl" | "tp" }[] = []
        if (cur.sl != null) checks.push({ price: cur.sl, reason: "sl" })
        if (cur.tp != null) checks.push({ price: cur.tp, reason: "tp" })
        // Order the checks by where the path reaches first.
        checks.sort((x, y) => Math.abs(lvl(x.price) - a) - Math.abs(lvl(y.price) - a))
        for (const c of checks) {
          const L = lvl(c.price)
          const gapped = i === 1 && wasOpen && !filledHere && (
            c.reason === "sl"
              ? (cur.side === "buy" ? a <= L : a >= L)
              : (cur.side === "buy" ? a >= L : a <= L)
          )
          if (gapped || (L >= lo && L <= hi)) {
            const price = gapped ? exitPx(a) : c.price
            cur = close(cur, price, Math.min(barEnd, bar.time + 1), c.reason, spec, bar)
            balance += cur.pnl!
            events.push(cur)
            break
          }
        }
      }
      if (cur.status === "closed") break
    }
    return cur
  })
  return { acc: { ...acc, balance: round(balance, 2), positions }, events }
}

export function closePosition(acc: AccountState, id: string, bar: Bar, cursor: number, spec: SymbolSpec): AccountState {
  const sp = spreadOf(spec, bar)
  let balance = acc.balance
  const positions = acc.positions.map((p) => {
    if (p.id !== id) return p
    if (p.status === "pending") return { ...p, status: "cancelled" as const, closeTime: cursor }
    if (p.status !== "open") return p
    const c = close(p, p.side === "buy" ? bar.close : bar.close + sp, cursor, "manual", spec, bar)
    balance += c.pnl!
    return c
  })
  return { ...acc, balance: round(balance, 2), positions }
}

export function modify(acc: AccountState, id: string, patch: { sl?: number | null; tp?: number | null; entry?: number }, spec?: SymbolSpec): AccountState {
  return {
    ...acc,
    positions: acc.positions.map((p) => {
      if (p.id !== id || (p.status !== "open" && p.status !== "pending")) return p
      const next = { ...p, ...patch }
      if (p.status === "pending" && patch.entry === undefined) next.entry = p.entry
      if (p.status === "open") {
        next.entry = p.entry
        // A stop added after the fill becomes the initial risk for R multiples.
        if (p.riskUsd == null && next.sl != null && spec) next.riskUsd = Math.abs(pnlOf(next, next.sl, spec)) || undefined
      }
      return next
    }),
  }
}

export function floating(acc: AccountState, bar: Bar | null, spec: SymbolSpec) {
  if (!bar) return 0
  const sp = spreadOf(spec, bar)
  return acc.positions
    .filter((p) => p.status === "open")
    .reduce((s, p) => s + pnlOf(p, p.side === "buy" ? bar.close : bar.close + sp, spec), 0)
}

export interface Stats {
  trades: number
  wins: number
  losses: number
  winRate: number
  net: number
  grossWin: number
  grossLoss: number
  profitFactor: number
  avgR: number | null
  expectancy: number
  maxDrawdown: number
  maxDrawdownPct: number
  bySession: Record<SessionName, { trades: number; net: number; wins: number }>
  equity: { time: number; value: number }[]
}

export function stats(acc: AccountState): Stats {
  const closed = acc.positions.filter((p) => p.status === "closed").sort((a, b) => a.closeTime! - b.closeTime!)
  const wins = closed.filter((p) => p.pnl! > 0)
  const losses = closed.filter((p) => p.pnl! <= 0)
  const grossWin = wins.reduce((s, p) => s + p.pnl!, 0)
  const grossLoss = -losses.reduce((s, p) => s + p.pnl!, 0)
  const rs = closed.filter((p) => p.riskUsd).map((p) => p.pnl! / p.riskUsd!)
  const bySession = { Asia: { trades: 0, net: 0, wins: 0 }, London: { trades: 0, net: 0, wins: 0 }, "New York": { trades: 0, net: 0, wins: 0 }, Off: { trades: 0, net: 0, wins: 0 } }
  let eq = acc.startBalance
  let peak = eq
  let maxDd = 0
  let maxDdPct = 0
  const equity = [{ time: closed[0]?.openTime ?? 0, value: eq }]
  for (const p of closed) {
    eq += p.pnl!
    peak = Math.max(peak, eq)
    maxDd = Math.max(maxDd, peak - eq)
    maxDdPct = Math.max(maxDdPct, peak ? (peak - eq) / peak : 0)
    equity.push({ time: p.closeTime!, value: round(eq, 2) })
    const s = bySession[p.session ?? "Off"]
    s.trades++
    s.net = round(s.net + p.pnl!, 2)
    if (p.pnl! > 0) s.wins++
  }
  const net = grossWin - grossLoss
  return {
    trades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? wins.length / closed.length : 0,
    net: round(net, 2),
    grossWin: round(grossWin, 2),
    grossLoss: round(grossLoss, 2),
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin ? Infinity : 0,
    avgR: rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : null,
    expectancy: closed.length ? net / closed.length : 0,
    maxDrawdown: round(maxDd, 2),
    maxDrawdownPct: maxDdPct,
    bySession,
    equity,
  }
}
