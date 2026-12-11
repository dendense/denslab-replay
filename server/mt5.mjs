// Minimal MCP (Streamable HTTP) client for the MetaTrader 5 built-in MCP server.
// Read-only by design: only the tools in READ_TOOLS can be called. This app never sends orders
// to MT5; every trade in replay is simulated in the browser.
import { env, loadConfig } from "./config.mjs"

const READ_TOOLS = new Set([
  "get_time_information",
  "terminal_get_info",
  "get_marketwatch_symbols",
  "get_chart_history",
  "trade_order_calc_profit", // a calculator: reads contract terms, places nothing
])

const cleanToken = (v) => {
  const t = String(v || "").trim().replace(/^["'`]+|["'`,}\]]+$/g, "").trim().replace(/^Bearer\s+/i, "").trim()
  return t || null
}

let session = null
let nextId = 1
let lastStatus = { connected: false, error: "not checked", at: 0 }

const url = () => process.env.MT5_MCP_URL || loadConfig().mt5?.url || "http://127.0.0.1:22346/mcp"

async function post(body, sid) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }
  if (sid) headers["Mcp-Session-Id"] = sid
  const token = cleanToken(env("MT5_MCP_TOKEN"))
  if (token) headers.Authorization = "Bearer " + token
  const res = await fetch(url(), { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) })
  const newSid = res.headers.get("mcp-session-id")
  if (res.status === 401) {
    throw new Error(token
      ? "MT5 MCP rejected the token (401). Copy it again from MT5 → Tools → Options → MCP"
      : "MT5 MCP needs a token: run `npm run setup` or set MT5_MCP_TOKEN in .env")
  }
  if (res.status === 202 || body.id === undefined) return { sid: newSid }
  if (!res.ok) throw new Error(`MT5 MCP HTTP ${res.status}`)
  const type = res.headers.get("content-type") || ""
  const raw = await res.text()
  let msg = null
  if (type.includes("text/event-stream")) {
    for (const block of raw.split(/\n\n/)) {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("")
      if (!data) continue
      try { const j = JSON.parse(data); if (j.id === body.id) { msg = j; break } } catch { /* skip */ }
    }
  } else msg = JSON.parse(raw)
  if (!msg) throw new Error("MT5 MCP: empty response")
  if (msg.error) throw new Error(`MT5 MCP: ${msg.error.message}`)
  return { sid: newSid, result: msg.result }
}

async function connect() {
  const r = await post({ jsonrpc: "2.0", id: nextId++, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "denslab-replay", version: "0.1.0" } } })
  session = { sid: r.sid || null, info: r.result }
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, session.sid).catch(() => {})
  return session
}

async function rpc(method, params) {
  if (!session) await connect()
  try {
    return (await post({ jsonrpc: "2.0", id: nextId++, method, params }, session.sid)).result
  } catch (e) {
    if (/401|token/.test(e.message)) throw e
    session = null // expired session or terminal restart: retry once
    await connect()
    return (await post({ jsonrpc: "2.0", id: nextId++, method, params }, session.sid)).result
  }
}

const humanError = (e) => (e.cause && e.cause.code === "ECONNREFUSED") || /fetch failed/.test(e.message)
  ? "MetaTrader 5 is not running, or its MCP server is off"
  : e.message

export async function status(force = false) {
  if (!force && Date.now() - lastStatus.at < 5000) return lastStatus
  try {
    if (!session) await connect()
    lastStatus = { connected: true, server: session.info?.serverInfo ?? null, at: Date.now() }
  } catch (e) {
    session = null
    lastStatus = { connected: false, error: humanError(e), at: Date.now() }
  }
  return lastStatus
}

export const textOf = (r) => (r && Array.isArray(r.content) ? r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n") : JSON.stringify(r))

export async function callRead(name, args) {
  if (!READ_TOOLS.has(name)) throw new Error(`MT5 tool ${name} is not on the read-only list`)
  let r
  try { r = await rpc("tools/call", { name, arguments: args || {} }) } catch (e) { throw new Error(humanError(e)) }
  if (r && r.isError) throw new Error(textOf(r))
  return r
}

const json = (r) => {
  const t = textOf(r)
  try { return JSON.parse(t) } catch { throw new Error("MT5 reply is not JSON: " + t.slice(0, 160)) }
}

// Candle times from MT5 are in trade-server time. Offset to UTC, rounded to 15 minutes, cached 10 min.
let offset = { sec: 0, at: 0 }
export async function serverOffset() {
  if (Date.now() - offset.at < 600000) return offset.sec
  const j = json(await callRead("get_time_information", {}))
  const srv = Date.parse(j.trade_server_last_known_time + "Z")
  const utc = Date.parse(j.utc_time)
  offset = { sec: Number.isFinite(srv - utc) ? Math.round((srv - utc) / 900000) * 900 : 0, at: Date.now() }
  return offset.sec
}

const iso = (sec) => new Date(sec * 1000).toISOString().slice(0, 19)

/** Bars [fromSec, toSec] in UTC seconds. Returns [time, o, h, l, c, volume, spread][] sorted. */
export async function history(brokerSymbol, tf, fromSec, toSec) {
  const off = await serverOffset()
  let r
  try {
    r = await callRead("get_chart_history", { symbol: brokerSymbol, period: tf, datetime_from: iso(fromSec + off), datetime_to: iso(toSec + off) })
  } catch (e) {
    if (/symbol not found/i.test(e.message)) throw new Error(`${brokerSymbol} has no chart data in MT5. Show it in Market Watch first (Ctrl+M, right-click, Symbols)`)
    throw e
  }
  const j = json(r)
  const rows = []
  for (const c of j.history || []) {
    const t = Math.floor(Date.parse(c.time + "Z") / 1000) - off
    if (!Number.isFinite(t)) continue
    rows.push([t, +c.open, +c.high, +c.low, +c.close, +(c.tick_volume ?? c.volume ?? c.real_volume ?? 0), +(c.spread ?? 0)])
  }
  rows.sort((a, b) => a[0] - b[0])
  return rows
}

export async function symbols() {
  const j = json(await callRead("get_marketwatch_symbols", { include_hidden: true, limit: 5000 }))
  const list = Array.isArray(j) ? j : j.symbols || []
  return list.map((s) => (typeof s === "string" ? { name: s } : { ...s, name: s.symbol ?? s.name }))
}

/** Digits and contract size (profit of 1 lot over a 1.0 price move, in account currency). */
export async function symbolSpec(name) {
  const j = json(await callRead("get_marketwatch_symbols", { symbol: name }))
  const s = (j.symbols || [])[0]
  if (!s) throw new Error(`${name} is not in the MT5 Market Watch`)
  const price = +s.bid || +s.ask || 1
  let contractSize = null
  try {
    const r = json(await callRead("trade_order_calc_profit", { symbol: name, type: "buy", volume: 1, price_open: price, price_close: price + 1 }))
    if (Number.isFinite(+r.profit) && +r.profit !== 0) contractSize = Math.round(Math.abs(+r.profit) * 1e4) / 1e4
  } catch { /* keep null: the caller falls back to a default */ }
  return { name, digits: Number.isFinite(+s.digits) ? +s.digits : null, contractSize, bid: +s.bid || null }
}
