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

/**
 * Time ↔ logical index over the chart's bar times. Inside the data it interpolates between bars;
 * outside it extrapolates by the timeframe, so drawings can sit in the future or before the first bar.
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
    if (t <= ts[0]) return (t - ts[0]) / this.step
    if (t >= ts[n - 1]) return n - 1 + (t - ts[n - 1]) / this.step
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
    if (l <= 0) return Math.round(ts[0] + l * this.step)
    if (l >= n - 1) return Math.round(ts[n - 1] + (l - (n - 1)) * this.step)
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
