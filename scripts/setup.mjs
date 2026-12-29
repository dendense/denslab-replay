#!/usr/bin/env node
// Install wizard: checks Node, installs dependencies, connects to the MetaTrader 5 MCP server,
// maps the four symbols to your broker's names, writes config.json and .env, and can run the first sync.
//
//   npm run setup               interactive
//   npm run setup -- --yes      accept every default (token from MT5_MCP_TOKEN env var)
//   flags: --skip-install  --no-sync
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import readline from "node:readline"
import { stdin, stdout } from "node:process"

const ROOT = path.resolve(import.meta.dirname, "..")
const args = new Set(process.argv.slice(2))
const YES = args.has("--yes") || args.has("-y")
const c = {
  b: (s) => `\x1b[1m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  ok: (s) => `\x1b[38;2;25;163;164m${s}\x1b[0m`,
  warn: (s) => `\x1b[38;2;255;154;31m${s}\x1b[0m`,
  err: (s) => `\x1b[38;2;247;72;53m${s}\x1b[0m`,
}
const TOTAL = 6
const step = (n, t) => console.log(`\n${c.ok(`[${n}/${TOTAL}]`)} ${c.b(t)}`)

const rl = readline.createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY })
async function ask(q, def = "") {
  if (YES) return def
  const a = await new Promise((r) => rl.question(`  ${q}${def ? c.dim(` [${def}]`) : ""}: `, r))
  return a.trim() || def
}
async function confirm(q, def = true) {
  const a = (await ask(`${q} ${def ? "(Y/n)" : "(y/N)"}`, "")).toLowerCase()
  if (!a) return def
  return a.startsWith("y")
}
/** Read a secret without echoing it. */
async function askSecret(q) {
  if (YES || !stdin.isTTY) return ""
  stdout.write(`  ${q}: `)
  return new Promise((resolve) => {
    let buf = ""
    stdin.setRawMode(true)
    stdin.resume()
    const onData = (d) => {
      for (const ch of d.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false)
          stdin.off("data", onData)
          stdout.write("\n")
          return resolve(buf.trim())
        }
        if (ch === "\u0003") process.exit(130)
        if (ch === "\u007f") { if (buf) { buf = buf.slice(0, -1); stdout.write("\b \b") } continue }
        buf += ch
        stdout.write("•")
      }
    }
    stdin.on("data", onData)
  })
}

function readJson(f) {
  try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return null }
}

const DEFAULT_SYMBOLS = {
  XAUUSD: { label: "Gold", digits: 3, contractSize: 100, pair: "XAGUSD", role: "primary", match: [/^XAUUSD/i, /^GOLD/i] },
  NAS100: { label: "Nasdaq 100", digits: 2, contractSize: 1, pair: "SPX500", role: "primary", match: [/^USTEC/i, /^NAS100/i, /^US100/i, /^NDX/i, /^NQ/i, /^USTECH/i] },
  XAGUSD: { label: "Silver", digits: 4, contractSize: 5000, pair: "XAUUSD", role: "smt", match: [/^XAGUSD/i, /^SILVER/i] },
  SPX500: { label: "S&P 500", digits: 2, contractSize: 1, pair: "NAS100", role: "smt", match: [/^US500/i, /^SPX500/i, /^SP500/i, /^SPX/i, /^US\.?500/i, /^ES/i] },
}

async function main() {
  console.log(`\n${c.b("denslab·replay")} setup  ${c.dim("bar replay & backtesting on your MT5 data")}`)

  // 1. Node
  step(1, "Node.js")
  const [maj, min] = process.versions.node.split(".").map(Number)
  if (maj < 22 || (maj === 22 && min < 13)) {
    console.log(c.err(`  Node ${process.versions.node} is too old. Install Node 22.13 or newer (it ships node:sqlite).`))
    process.exit(1)
  }
  console.log(`  ${c.ok("✓")} Node ${process.versions.node}`)

  // 2. dependencies
  step(2, "Dependencies")
  if (args.has("--skip-install")) console.log(c.dim("  skipped (--skip-install)"))
  else if (fs.existsSync(path.join(ROOT, "node_modules", "lightweight-charts"))) console.log(`  ${c.ok("✓")} already installed`)
  else {
    console.log("  Running npm install…")
    const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" })
    if (r.status !== 0) { console.log(c.err("  npm install failed")); process.exit(1) }
    console.log(`  ${c.ok("✓")} installed`)
  }

  // Lazy imports: these read config.json / .env, which we write below.
  const config = await import("../server/config.mjs")

  // 3. MT5
  step(3, "MetaTrader 5 MCP server")
  console.log(c.dim("  In MT5: Tools → Options → MCP. Enable the server and copy its token."))
  const existing = readJson(path.join(ROOT, "config.json")) ?? readJson(path.join(ROOT, "config.example.json"))
  const url = await ask("MCP URL", existing?.mt5?.url ?? "http://127.0.0.1:22346/mcp")
  const hadToken = !!config.env("MT5_MCP_TOKEN")
  let token = process.env.MT5_MCP_TOKEN || ""
  if (!token) token = await askSecret(hadToken ? "Token (Enter keeps the saved one)" : "Token")
  if (token) config.writeEnvKey("MT5_MCP_TOKEN", token.replace(/^Bearer\s+/i, ""))
  if (!fs.existsSync(path.join(ROOT, ".env"))) config.writeEnvKey("API_PORT", "5179")
  process.env.MT5_MCP_URL = url

  const mt5 = await import("../server/mt5.mjs")
  let connected = false
  for (let attempt = 0; attempt < 3 && !connected; attempt++) {
    const st = await mt5.status(true)
    if (st.connected) {
      connected = true
      console.log(`  ${c.ok("✓")} connected to ${st.server?.name ?? "MT5"} ${st.server?.version ?? ""}`)
    } else {
      console.log(`  ${c.warn("!")} ${st.error}`)
      if (YES || !(await confirm("Retry? (start MT5 and enable MCP first)"))) break
      if (/token/i.test(st.error)) {
        const t = await askSecret("Token")
        if (t) config.writeEnvKey("MT5_MCP_TOKEN", t.replace(/^Bearer\s+/i, ""))
      }
    }
  }
  if (!connected) console.log(c.dim("  Continuing without MT5. Run `npm run setup` again later, or sync from the app."))

  // 4. symbols
  step(4, "Symbols")
  const names = connected ? (await mt5.symbols().catch(() => [])).map((s) => s.name).filter(Boolean) : []
  const symbols = {}
  let suffix = null
  for (const [key, d] of Object.entries(DEFAULT_SYMBOLS)) {
    const prev = existing?.symbols?.[key]
    const hits = names.filter((n) => d.match.some((re) => re.test(n)))
    // Prefer the broker suffix already chosen (e.g. "m" on Exness), then the shortest name.
    hits.sort((a, b) => (suffix && b.endsWith(suffix) ? 1 : 0) - (suffix && a.endsWith(suffix) ? 1 : 0) || a.length - b.length)
    const guess = hits[0] ?? prev?.broker ?? key
    if (hits.length > 1) console.log(c.dim(`  ${key} candidates: ${hits.slice(0, 8).join(", ")}`))
    const broker = await ask(`${key.padEnd(6)} (${d.label}) broker symbol`, guess)
    if (!suffix && key === "XAUUSD" && broker.toUpperCase().startsWith("XAUUSD")) suffix = broker.slice(6) || null
    let digits = prev?.digits ?? d.digits
    let contractSize = prev?.contractSize ?? d.contractSize
    // Stored spreads are in points of the installed `digits`, so keep it and record the broker's own.
    const installed = readJson(path.join(ROOT, "config.json"))?.symbols?.[key]?.digits
    let brokerDigits
    if (connected) {
      try {
        const sp = await mt5.symbolSpec(broker)
        if (sp.digits != null) {
          digits = installed ?? sp.digits
          if (sp.digits !== digits) brokerDigits = sp.digits
        }
        if (sp.contractSize) contractSize = sp.contractSize
        console.log(`    ${c.ok("✓")} ${broker}: ${digits} digits, 1 lot = ${contractSize} units`)
        const now = Math.floor(Date.now() / 1000)
        await mt5.history(broker, "D1", now - 10 * 86400, now).catch((e) => console.log(`    ${c.warn("!")} ${e.message}`))
      } catch (e) {
        console.log(`    ${c.warn("!")} ${e.message}. Using ${digits} digits, contract ${contractSize}.`)
      }
    }
    symbols[key] = { broker, label: d.label, digits, brokerDigits, contractSize, pair: d.pair, role: d.role }
  }

  // 5. range & timeframes
  step(5, "Data range and timeframes")
  const from = await ask("From date", existing?.range?.from ?? "2020-01-01")
  const to = await ask("To date", existing?.range?.to ?? "2026-12-31")
  console.log(c.dim("  M1 makes replay candles grow minute by minute but is ~2.5M bars per symbol for 7 years."))
  const tfAll = ["M1", "M3", "M5", "M15", "M30", "H1", "H4", "D1"]
  const tfIn = await ask("Timeframes", (existing?.timeframes ?? tfAll).join(","))
  const timeframes = tfIn.split(/[,\s]+/).map((s) => s.toUpperCase()).filter((t) => tfAll.includes(t))
  const cfg = { mt5: { ...existing?.mt5, url }, range: { from, to }, timeframes: timeframes.length ? timeframes : tfAll, symbols }
  config.saveConfig(cfg)
  console.log(`  ${c.ok("✓")} wrote config.json`)

  // 6. first sync
  step(6, "First data sync")
  if (!connected || args.has("--no-sync")) console.log(c.dim("  skipped. Later: `npm run sync` or the Data dialog in the app."))
  else {
    const quick = timeframes.filter((t) => t !== "M1")
    console.log(c.dim(`  Fetches ${Object.keys(symbols).length} symbols × ${quick.join(", ")}. It can be stopped and resumed.`))
    if (await confirm("Sync now?", true)) {
      const sync = await import("../server/sync.mjs")
      let last = 0
      const job = await sync.run({
        timeframes: quick,
        onProgress: (j) => {
          if (Date.now() - last < 400) return
          last = Date.now()
          const pct = j.total ? ((j.done / j.total) * 100).toFixed(1) : "0.0"
          stdout.write(`\r  ${pct.padStart(5)}%  ${j.current?.symbol ?? ""} ${j.current?.tf ?? ""} ${j.current ? new Date(j.current.at * 1000).toISOString().slice(0, 10) : ""}   `)
        },
      })
      stdout.write("\n")
      if (job.error) console.log(c.err(`  ${job.error}`))
      else console.log(`  ${c.ok("✓")} +${job.added.toLocaleString()} bars`)
      if (timeframes.includes("M1")) console.log(c.dim("  M1 left out to keep this quick. Run `npm run sync -- --tf M1` when you want it."))
    }
  }

  console.log(`\n${c.ok("Done.")} Start the app:\n\n  ${c.b("npm run dev")}      ${c.dim("→ http://localhost:5178")}\n  ${c.dim("or")} ${c.b("npm run build && npm start")}  ${c.dim("→ http://localhost:5179")}\n`)
  rl.close()
  process.exit(0)
}

main().catch((e) => {
  console.error(c.err(`\nSetup failed: ${e.message}`))
  process.exit(1)
})
