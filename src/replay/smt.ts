// Smart Money Technique (SMT) divergence between two correlated symbols.
// A swing high/low is a fractal pivot confirmed by `strength` bars on each side, so a pivot is only
// known `strength` bars after it formed. In replay this means no look-ahead: pass only known bars.
//
// Bearish SMT: at matching swing highs, one symbol makes a higher high and the other does not.
// Bullish SMT: at matching swing lows, one symbol makes a lower low and the other does not.
import type { Bar } from "@/lib/api"

export interface Pivot {
  time: number
  price: number
  kind: "high" | "low"
  index: number
}

export function pivots(bars: Bar[], strength = 3): Pivot[] {
  const out: Pivot[] = []
  for (let i = strength; i < bars.length - strength; i++) {
    let isHigh = true
    let isLow = true
    for (let k = 1; k <= strength; k++) {
      if (bars[i - k].high >= bars[i].high || bars[i + k].high > bars[i].high) isHigh = false
      if (bars[i - k].low <= bars[i].low || bars[i + k].low < bars[i].low) isLow = false
      if (!isHigh && !isLow) break
    }
    if (isHigh) out.push({ time: bars[i].time, price: bars[i].high, kind: "high", index: i })
    if (isLow) out.push({ time: bars[i].time, price: bars[i].low, kind: "low", index: i })
  }
  return out
}

export interface Smt {
  kind: "bullish" | "bearish"
  /** Swing pair on the primary symbol: [previous, current]. */
  a: [Pivot, Pivot]
  /** Matching swing pair on the correlated symbol. */
  b: [Pivot, Pivot]
  time: number // time of the newer swing
  leader: "a" | "b" // the symbol that made the new extreme
}

/**
 * Match each swing of A to the nearest swing of the same kind on B within `tolSec`,
 * then compare consecutive matched swings.
 */
export function detectSmt(a: Bar[], b: Bar[], stepSec: number, strength = 3, tolBars = 3, maxGapBars = 60): Smt[] {
  const pa = pivots(a, strength)
  const pb = pivots(b, strength)
  const tol = tolBars * stepSec
  const out: Smt[] = []
  for (const kind of ["high", "low"] as const) {
    const sa = pa.filter((p) => p.kind === kind)
    const sb = pb.filter((p) => p.kind === kind)
    const matched: [Pivot, Pivot][] = []
    let j = 0
    for (const p of sa) {
      while (j < sb.length - 1 && Math.abs(sb[j + 1].time - p.time) <= Math.abs(sb[j].time - p.time)) j++
      const q = sb[j]
      if (q && Math.abs(q.time - p.time) <= tol) matched.push([p, q])
    }
    for (let i = 1; i < matched.length; i++) {
      const [a0, b0] = matched[i - 1]
      const [a1, b1] = matched[i]
      if (a1.index - a0.index > maxGapBars) continue
      if (kind === "high") {
        const aHH = a1.price > a0.price
        const bHH = b1.price > b0.price
        if (aHH !== bHH) out.push({ kind: "bearish", a: [a0, a1], b: [b0, b1], time: Math.max(a1.time, b1.time), leader: aHH ? "a" : "b" })
      } else {
        const aLL = a1.price < a0.price
        const bLL = b1.price < b0.price
        if (aLL !== bLL) out.push({ kind: "bullish", a: [a0, a1], b: [b0, b1], time: Math.max(a1.time, b1.time), leader: aLL ? "a" : "b" })
      }
    }
  }
  return out.sort((x, y) => x.time - y.time)
}
