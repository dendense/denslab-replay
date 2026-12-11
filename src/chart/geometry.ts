export interface Pt {
  time: number
  price: number
}

export interface XY {
  x: number
  y: number
}

export function distToSegment(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Extend segment a→b to the box edges. `both` extends backwards too. */
export function extendLine(a: XY, b: XY, width: number, height: number, both: boolean): [XY, XY] {
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (!dx && !dy) return [a, b]
  const far = (Math.max(width, height) + Math.abs(a.x) + Math.abs(a.y)) * 4
  const len = Math.hypot(dx, dy)
  const ux = dx / len
  const uy = dy / len
  const end = { x: a.x + ux * far, y: a.y + uy * far }
  const start = both ? { x: a.x - ux * far, y: a.y - uy * far } : a
  return [start, end]
}

// Market time: the weekend (Fri 22:00 to Sun 22:00 UTC) has no bars, so extrapolating past the loaded
// data must skip it, or a drawing made on another timeframe lands days away from its real bar.
const WEEK = 7 * 86400
const MONDAY = 4 * 86400 // 1970-01-05 00:00 UTC
const CLOSE = 4 * 86400 + 22 * 3600 // Friday 22:00, offset in the week
const SHUT = 2 * 86400 // closed for 48h
const OPEN_WEEK = WEEK - SHUT

/** Open-market seconds from a fixed origin up to t. Flat across the weekend. */
export function marketSecs(t: number): number {
  const w = Math.floor((t - MONDAY) / WEEK)
  const o = t - MONDAY - w * WEEK
  return w * OPEN_WEEK + (o < CLOSE ? o : o < CLOSE + SHUT ? CLOSE : o - SHUT)
}

/** Inverse of marketSecs (lands on the open side of a weekend). */
export function fromMarketSecs(c: number): number {
  const w = Math.floor(c / OPEN_WEEK)
  const r = c - w * OPEN_WEEK
  return MONDAY + w * WEEK + (r < CLOSE ? r : r + SHUT)
}

/**
 * Time ↔ logical index over the chart's bar times. Inside the data it interpolates between bars;
 * outside it extrapolates by the timeframe in market time (weekends skipped), so drawings can sit
 * in the future or before the first loaded bar.
 */
export class TimeIndex {
  times: number[] = []
  step = 60

  set(times: number[], step: number) {
    this.times = times
    this.step = step
  }

  toLogical(t: number): number {
    const ts = this.times
    const n = ts.length
    if (!n) return 0
    if (t <= ts[0]) return (marketSecs(t) - marketSecs(ts[0])) / this.step
    if (t >= ts[n - 1]) return n - 1 + (marketSecs(t) - marketSecs(ts[n - 1])) / this.step
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (ts[mid] <= t) lo = mid
      else hi = mid
    }
    const span = ts[hi] - ts[lo]
    // Inside a gap (weekend), keep the point on the bar it belongs to.
    return lo + Math.min(1, (t - ts[lo]) / Math.min(span, this.step))
  }

  toTime(l: number): number {
    const ts = this.times
    const n = ts.length
    if (!n) return 0
    if (l <= 0) return Math.round(fromMarketSecs(marketSecs(ts[0]) + l * this.step))
    if (l >= n - 1) return Math.round(fromMarketSecs(marketSecs(ts[n - 1]) + (l - (n - 1)) * this.step))
    const i = Math.floor(l)
    const f = l - i
    return Math.round(ts[i] + f * Math.min(ts[i + 1] - ts[i], this.step))
  }

  /** Snap a time to the open time of the bar under it. */
  snap(t: number): number {
    const l = Math.round(this.toLogical(t))
    return this.toTime(l)
  }
}
