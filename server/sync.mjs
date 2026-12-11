// Downloads bars from MT5 into SQLite for the configured symbols, timeframes and date range.
// Run as a CLI (`npm run sync -- --symbols XAUUSD,NAS100 --tf M5,H1`) or from the app (POST /api/sync).
// Resumable: each run only fetches what is missing before the first stored bar and after the last one.
import { loadConfig, TF_SEC } from "./config.mjs"
import * as mt5 from "./mt5.mjs"
import { putBars, firstTime, lastTime, kvGet, kvSet } from "./db.mjs"

const BARS_PER_CALL = 4000

export const job = {
  running: false,
  cancel: false,
  startedAt: 0,
  finishedAt: 0,
  error: null,
  current: null, // { symbol, tf, at }
  done: 0,
  total: 0,
  added: 0,
  log: [],
}

function note(msg) {
  job.log.push({ at: Date.now(), msg })
  if (job.log.length > 200) job.log.shift()
}

async function fetchSpan(symKey, broker, tf, from, to, onChunk) {
  const step = BARS_PER_CALL * TF_SEC[tf]
  let added = 0
  for (let t = from; t < to && !job.cancel; t += step) {
    const end = Math.min(t + step, to)
    const rows = await mt5.history(broker, tf, t, end - 1)
    added += putBars(symKey, tf, rows.filter((r) => r[0] >= t && r[0] < end))
    onChunk?.(end)
  }
  return added
}

/**
 * First date MT5 has for a symbol, found with yearly D1 requests. Brokers keep different depths
 * (some index CFDs start in 2022), and asking MT5 for empty ranges is slow, so this runs once per symbol.
 */
async function firstAvailable(symKey, broker, fromSec, toSec) {
  const known = kvGet(`start:${symKey}`)
  if (known && known.broker === broker) return known.t
  const YEAR = 366 * 86400
  for (let t = fromSec; t < toSec; t += YEAR) {
    const rows = await mt5.history(broker, "D1", t, Math.min(t + YEAR, toSec))
    if (rows.length) {
      kvSet(`start:${symKey}`, { broker, t: rows[0][0] })
      note(`${symKey}: MT5 history starts ${new Date(rows[0][0] * 1000).toISOString().slice(0, 10)}`)
      return rows[0][0]
    }
  }
  return toSec
}

/** Plan: a list of { symbol, tf } with the spans to fetch. */
export function plan(opts = {}) {
  const cfg = loadConfig()
  const syms = (opts.symbols?.length ? opts.symbols : Object.keys(cfg.symbols)).filter((s) => cfg.symbols[s])
  const tfs = (opts.timeframes?.length ? opts.timeframes : cfg.timeframes).filter((tf) => TF_SEC[tf])
  const now = Math.floor(Date.now() / 1000)
  const end = Math.min(cfg.toSec, now)
  const items = []
  for (const s of syms) {
    for (const tf of tfs) {
      const first = firstTime(s, tf)
      const last = lastTime(s, tf)
      const earliest = kvGet(`earliest:${s}:${tf}`) // MT5 had nothing before this; do not ask again
      const spans = []
      if (first == null) spans.push([earliest ?? cfg.fromSec, end])
      else {
        const backTo = Math.max(cfg.fromSec, earliest ?? cfg.fromSec)
        if (first - backTo > 7 * 86400) spans.push([backTo, first])
        if (end - last > TF_SEC[tf]) spans.push([last, end])
      }
      items.push({ symbol: s, broker: cfg.symbols[s].broker, tf, spans })
    }
  }
  return items
}

export async function run(opts = {}) {
  if (job.running) throw new Error("A sync is already running")
  Object.assign(job, { running: true, cancel: false, startedAt: Date.now(), finishedAt: 0, error: null, current: null, done: 0, total: 0, added: 0, log: [] })
  try {
    const st = await mt5.status(true)
    if (!st.connected) throw new Error(st.error)
    const items = plan(opts)
    const cfg = loadConfig()
    const starts = {}
    for (const it of items) {
      if (starts[it.symbol] === undefined) starts[it.symbol] = await firstAvailable(it.symbol, it.broker, cfg.fromSec, Math.min(cfg.toSec, Math.floor(Date.now() / 1000)))
      it.spans = it.spans.map(([f, t]) => [Math.max(f, starts[it.symbol] - 86400), t]).filter(([f, t]) => t > f)
    }
    const secs = (it) => it.spans.reduce((a, [f, t]) => a + Math.max(0, t - f), 0)
    job.total = items.reduce((a, it) => a + secs(it), 0)
    note(`Plan: ${items.length} series`)
    for (const it of items) {
      if (job.cancel) break
      for (const [from, to] of it.spans) {
        if (job.cancel) break
        let prev = from
        job.current = { symbol: it.symbol, tf: it.tf, at: from }
        const n = await fetchSpan(it.symbol, it.broker, it.tf, from, to, (at) => {
          job.done += at - prev
          prev = at
          job.current = { symbol: it.symbol, tf: it.tf, at }
          opts.onProgress?.(job)
        })
        job.added += n
        note(`${it.symbol} ${it.tf}: +${n} bars`)
      }
      const first = firstTime(it.symbol, it.tf)
      if (first != null) kvSet(`earliest:${it.symbol}:${it.tf}`, first)
    }
    if (job.cancel) note("Cancelled")
  } catch (e) {
    job.error = e.message
    note("Error: " + e.message)
  } finally {
    job.running = false
    job.current = null
    job.finishedAt = Date.now()
  }
  return job
}

/** Pull the newest bars for one series (live mode). Cheap: only from the last stored bar. */
export async function refreshLatest(symKey, tf) {
  const cfg = loadConfig()
  const s = cfg.symbols[symKey]
  if (!s) throw new Error("unknown symbol " + symKey)
  const now = Math.floor(Date.now() / 1000)
  const last = lastTime(symKey, tf) ?? now - 500 * TF_SEC[tf]
  const rows = await mt5.history(s.broker, tf, last, now + TF_SEC[tf])
  putBars(symKey, tf, rows)
  return rows.length
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : undefined }
  const symbols = arg("symbols")?.split(",")
  const timeframes = arg("tf")?.split(",")
  const items = plan({ symbols, timeframes })
  for (const it of items) {
    const span = it.spans.map(([f, t]) => `${new Date(f * 1000).toISOString().slice(0, 10)}→${new Date(t * 1000).toISOString().slice(0, 10)}`).join(", ")
    console.log(`${it.symbol.padEnd(7)} ${it.tf.padEnd(4)} ${span || "up to date"}`)
  }
  let lastPrint = 0
  const r = await run({
    symbols,
    timeframes,
    onProgress: (j) => {
      if (Date.now() - lastPrint < 500) return
      lastPrint = Date.now()
      const pct = j.total ? ((j.done / j.total) * 100).toFixed(1) : "0"
      process.stdout.write(`\r${pct.padStart(5)}%  ${j.current?.symbol} ${j.current?.tf} ${new Date(j.current.at * 1000).toISOString().slice(0, 10)}   `)
    },
  })
  process.stdout.write("\n")
  for (const l of r.log) console.log(l.msg)
  process.exit(r.error ? 1 : 0)
}
