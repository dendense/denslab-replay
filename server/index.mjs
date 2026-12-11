// HTTP API for the replay app. Serves dist/ as well when it exists (npm run build && npm start).
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { ROOT, env, loadConfig, TF_SEC } from "./config.mjs"
import * as mt5 from "./mt5.mjs"
import * as store from "./db.mjs"
import * as sync from "./sync.mjs"

const PORT = Number(env("API_PORT", 5179))
const HOST = process.env.HOST || "127.0.0.1"
const DIST = path.join(ROOT, "dist")
const MAX_LIMIT = 20000

const send = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" })
  res.end(JSON.stringify(body))
}
const readBody = (req) => new Promise((resolve, reject) => {
  let raw = ""
  req.on("data", (c) => { raw += c; if (raw.length > 5e6) reject(new Error("body too large")) })
  req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}) } catch (e) { reject(e) } })
  req.on("error", reject)
})

function checkSeries(q) {
  const cfg = loadConfig()
  const symbol = q.get("symbol")
  const tf = q.get("tf")
  if (!cfg.symbols[symbol]) throw Object.assign(new Error("unknown symbol"), { code: 400 })
  if (!TF_SEC[tf]) throw Object.assign(new Error("unknown timeframe"), { code: 400 })
  return { cfg, symbol, tf }
}

const lastRefresh = new Map()
const lastOk = new Map()

const routes = {
  "GET /api/health": async () => {
    const st = await mt5.status()
    return { ok: true, mt5: st, db: store.DB_FILE.replace(ROOT + path.sep, "") }
  },
  "GET /api/config": async () => {
    const cfg = loadConfig()
    return { symbols: cfg.symbols, timeframes: cfg.timeframes, range: cfg.range, source: cfg.source }
  },
  "GET /api/coverage": async () => store.coverage(),
  "GET /api/bars": async (q) => {
    const { symbol, tf } = checkSeries(q)
    const limit = Math.min(Number(q.get("limit") || 1500), MAX_LIMIT)
    let rows
    if (q.get("from") && q.get("to")) rows = store.barsRange(symbol, tf, +q.get("from"), +q.get("to"))
    else if (q.get("from")) rows = store.barsFrom(symbol, tf, +q.get("from"), limit)
    else rows = store.barsBefore(symbol, tf, q.get("before") ? +q.get("before") : 2 ** 31, limit)
    return { symbol, tf, rows }
  },
  // Live mode: pull the newest bars from MT5 (throttled), then return the tail from SQLite.
  "GET /api/latest": async (q) => {
    const { symbol, tf } = checkSeries(q)
    const key = symbol + tf
    let error = null
    // Throttled per series, so several open tabs share one MT5 request.
    if (Date.now() - (lastRefresh.get(key) || 0) > 1500 && !sync.job.running) {
      lastRefresh.set(key, Date.now())
      const st = await mt5.status()
      if (st.connected) {
        try { await sync.refreshLatest(symbol, tf); lastOk.set(key, Date.now()) } catch (e) { error = e.message }
      } else error = st.error
    }
    const live = Date.now() - (lastOk.get(key) || 0) < 5000
    const since = q.get("since") ? +q.get("since") : 0
    const rows = since ? store.barsFrom(symbol, tf, since, 500) : store.barsBefore(symbol, tf, 2 ** 31, 3)
    return { symbol, tf, live, error, rows }
  },
  "GET /api/sync": async () => ({ ...sync.job, plan: sync.job.running ? undefined : sync.plan() }),
  "POST /api/sync": async (_q, body) => {
    if (sync.job.running) throw Object.assign(new Error("a sync is already running"), { code: 409 })
    sync.run({ symbols: body.symbols, timeframes: body.timeframes })
    return { started: true }
  },
  "DELETE /api/sync": async () => { sync.job.cancel = true; return { cancelling: true } },
  "GET /api/sessions": async () => store.listSessions().map(({ trades, drawings, ...s }) => ({ ...s, tradeCount: trades?.length ?? 0, _d: drawings ? 1 : 0 })),
}

async function handleParam(method, parts, q, req) {
  // /api/sessions/:id  and  /api/kv/:key
  if (parts[2] === "sessions" && parts[3]) {
    const id = decodeURIComponent(parts[3])
    if (method === "GET") return store.getSession(id) ?? Promise.reject(Object.assign(new Error("not found"), { code: 404 }))
    if (method === "PUT") return store.saveSession({ ...(await readBody(req)), id })
    if (method === "DELETE") { store.deleteSession(id); return { deleted: id } }
  }
  if (parts[2] === "kv" && parts[3]) {
    const key = decodeURIComponent(parts[3])
    if (!/^[\w:.-]{1,80}$/.test(key)) throw Object.assign(new Error("bad key"), { code: 400 })
    if (method === "GET") return { key, value: store.kvGet("ui:" + key) }
    if (method === "PUT") { const b = await readBody(req); store.kvSet("ui:" + key, b.value ?? null); return { key, saved: true } }
  }
  void q
  return undefined
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" }
function serveStatic(req, res) {
  if (!fs.existsSync(DIST)) {
    res.writeHead(404, { "Content-Type": "text/plain" })
    return res.end("No build found. Use `npm run dev` (web on port 5178) or run `npm run build` first.")
  }
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname)
  let file = path.join(DIST, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ""))
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html")
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" })
  fs.createReadStream(file).pipe(res)
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x")
  if (!u.pathname.startsWith("/api/")) return serveStatic(req, res)
  try {
    const route = routes[`${req.method} ${u.pathname}`]
    let out
    if (route) out = await route(u.searchParams, req.method === "POST" || req.method === "PUT" ? await readBody(req) : {})
    else out = await handleParam(req.method, u.pathname.split("/"), u.searchParams, req)
    if (out === undefined) return send(res, 404, { error: "not found" })
    send(res, 200, out)
  } catch (e) {
    send(res, e.code && Number.isInteger(e.code) ? e.code : 500, { error: e.message })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`denslab-replay API on http://${HOST}:${PORT}`)
  if (fs.existsSync(DIST)) console.log(`App: http://localhost:${PORT}`)
})
