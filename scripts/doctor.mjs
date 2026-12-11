#!/usr/bin/env node
// Quick health check: Node, config, MT5 connection, and what is in the database.
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const ok = (s) => console.log(`\x1b[38;2;25;163;164m✓\x1b[0m ${s}`)
const bad = (s) => console.log(`\x1b[38;2;247;72;53m✗\x1b[0m ${s}`)

const [maj, min] = process.versions.node.split(".").map(Number)
if (maj > 22 || (maj === 22 && min >= 13)) ok(`Node ${process.versions.node}`)
else bad(`Node ${process.versions.node}: needs 22.13+`)

fs.existsSync(path.join(ROOT, "node_modules")) ? ok("dependencies installed") : bad("dependencies missing: run npm install")
fs.existsSync(path.join(ROOT, "config.json")) ? ok("config.json") : bad("config.json missing: run npm run setup (using config.example.json for now)")

const { loadConfig, env } = await import("../server/config.mjs")
const cfg = loadConfig()
env("MT5_MCP_TOKEN") ? ok("MT5 token set in .env") : bad("MT5_MCP_TOKEN not set")

const mt5 = await import("../server/mt5.mjs")
const st = await mt5.status(true)
st.connected ? ok(`MT5 connected (${st.server?.name ?? "MCP"} ${st.server?.version ?? ""})`) : bad(`MT5: ${st.error}`)

const { coverage, DB_FILE } = await import("../server/db.mjs")
const cov = coverage()
ok(`database ${path.relative(ROOT, DB_FILE)}: ${cov.reduce((a, r) => a + r.n, 0).toLocaleString()} bars`)
for (const s of Object.keys(cfg.symbols)) {
  const rows = cov.filter((r) => r.sym === s)
  const line = cfg.timeframes.map((tf) => {
    const r = rows.find((x) => x.tf === tf)
    return `${tf}:${r ? new Date(r.first * 1000).toISOString().slice(0, 7) : "–"}`
  }).join("  ")
  console.log(`  ${s.padEnd(7)} ${cfg.symbols[s].broker.padEnd(9)} ${line}`)
}
