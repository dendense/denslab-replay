import { TF_SEC, type Bar, type Tf } from "./api"

export const floorTf = (t: number, tf: Tf) => {
  if (tf === "D1") return Math.floor(t / 86400) * 86400
  return Math.floor(t / TF_SEC[tf]) * TF_SEC[tf]
}

/** Aggregate lower-timeframe bars into one bar (they must all belong to the same higher bar). */
export function aggregate(bars: Bar[], time: number): Bar | null {
  if (!bars.length) return null
  let high = -Infinity
  let low = Infinity
  let volume = 0
  for (const b of bars) {
    if (b.high > high) high = b.high
    if (b.low < low) low = b.low
    volume += b.volume
  }
  const last = bars[bars.length - 1]
  return { time, open: bars[0].open, high, low, close: last.close, volume, spread: last.spread }
}

/** Resample a sorted list of bars into a higher timeframe. */
export function resample(bars: Bar[], tf: Tf): Bar[] {
  const out: Bar[] = []
  let bucket: Bar[] = []
  let key = -1
  for (const b of bars) {
    const k = floorTf(b.time, tf)
    if (k !== key && bucket.length) {
      out.push(aggregate(bucket, key)!)
      bucket = []
    }
    key = k
    bucket.push(b)
  }
  if (bucket.length) out.push(aggregate(bucket, key)!)
  return out
}

/** Binary search: index of the last bar with time <= t, or -1. */
export function indexAtOrBefore(bars: { time: number }[], t: number) {
  let lo = 0
  let hi = bars.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (bars[mid].time <= t) { ans = mid; lo = mid + 1 } else hi = mid - 1
  }
  return ans
}

export type SessionName = "Asia" | "London" | "New York" | "Off"

/** US daylight saving: 2nd Sunday of March 07:00 UTC to 1st Sunday of November 06:00 UTC. */
export function usDst(t: number) {
  const year = new Date(t * 1000).getUTCFullYear()
  const sunday = (month: number, nth: number, hour: number) => {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay()
    return Date.UTC(year, month, 1 + ((7 - first) % 7) + (nth - 1) * 7, hour) / 1000
  }
  return t >= sunday(2, 2, 7) && t < sunday(10, 1, 6)
}

/**
 * Session windows on the UTC day of `t`, in seconds of that day. In WIB (UTC+7), US winter: Asia 07:00, London 14:00,
 * New York 20:30 to 04:00. In US summer London, New York and the close come an hour earlier; Asia does not move.
 */
export function sessionsOn(t: number) {
  // Noon decides the whole day: the clocks change on a Sunday, while the market is closed.
  const early = usDst(Math.floor(t / 86400) * 86400 + 43200) ? 3600 : 0
  const london = 7 * 3600 - early
  const newYork = 13.5 * 3600 - early
  return [
    { name: "Asia", from: 0, to: london },
    { name: "London", from: london, to: newYork },
    { name: "New York", from: newYork, to: 21 * 3600 - early },
  ] as const
}

/** Trading session of a UTC timestamp. */
export function sessionOf(t: number): SessionName {
  const sec = t % 86400
  return sessionsOn(t).find((s) => sec >= s.from && sec < s.to)?.name ?? "Off"
}

const pad = (n: number) => String(n).padStart(2, "0")

/** Format a UTC timestamp shifted by tzOffset minutes. */
export function fmtTime(t: number, tzMin = 0, withDate = true) {
  const d = new Date((t + tzMin * 60) * 1000)
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  if (!withDate) return hm
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${hm}`
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

export function fmtPrice(p: number, digits: number) {
  return p.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function fmtMoney(v: number) {
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return (v < 0 ? "-$" : "$") + s
}
