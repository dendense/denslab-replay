// Paper trading in live mode. The account is walked through live M1 bars as they update: each poll
// only feeds the price movement since the previous poll, so an order placed mid-bar is not filled
// or stopped by the part of the bar that came before it.
import type { Bar } from "@/lib/api"
import * as broker from "./broker"

/** The newest M1 bar seen so far, as it was at the last poll. */
export type Seen = Pick<Bar, "time" | "high" | "low" | "close">

/** Saved per symbol under kv `paper:<symbol>`. */
export interface PaperState {
  acc: broker.AccountState
  seen: Seen | null
}

/**
 * The part of `b` that formed after `prev`, as a bar to walk. A newer bar is taken whole; an update
 * of the same bar starts at the previous close and only reaches a new high/low if the bar made one.
 */
export function liveSegment(prev: Seen | null, b: Bar): Bar | null {
  if (!prev || b.time > prev.time) return b
  if (b.time < prev.time) return null
  const high = b.high > prev.high ? b.high : Math.max(prev.close, b.close)
  const low = b.low < prev.low ? b.low : Math.min(prev.close, b.close)
  if (high === prev.close && low === prev.close && b.close === prev.close) return null
  return { ...b, open: prev.close, high, low }
}

/** Walk M1 bars (oldest first) through the account. Returns the new state. */
export function advance(st: PaperState, bars: Bar[], spec: broker.SymbolSpec): PaperState {
  let { acc, seen } = st
  for (const b of bars) {
    const seg = seen ? liveSegment(seen, b) : null // nothing to catch up on the very first look
    if (seg) acc = broker.processBar(acc, seg, b.time + 60, spec).acc
    if (!seen || b.time >= seen.time) seen = { time: b.time, high: b.high, low: b.low, close: b.close }
  }
  return { acc, seen }
}
