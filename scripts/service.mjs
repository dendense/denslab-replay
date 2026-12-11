#!/usr/bin/env node
// Runs denslab-replay as a macOS LaunchAgent: starts at login and is restarted by launchd
// whenever it stops. Usage:
//   npm run service install [-- --port 5177] [-- --no-build]
//   npm run service status | restart | logs | uninstall
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ROOT } from "../server/config.mjs"

const LABEL = "com.denslab.replay"
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`)
const LOG = path.join(os.homedir(), "Library", "Logs", "denslab-replay.log")
const DOMAIN = `gui/${process.getuid?.() ?? 501}`
const TARGET = `${DOMAIN}/${LABEL}`

const args = process.argv.slice(2)
const cmd = args.find((a) => !a.startsWith("-")) ?? "status"
const flag = (name) => args.includes(`--${name}`)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}

if (process.platform !== "darwin") {
  console.error("The service command uses launchd and works on macOS only.")
  console.error("On Linux or Windows, run `npm run build && npm start` under systemd, pm2 or Task Scheduler.")
  process.exit(1)
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const launchctl = (...a) => spawnSync("launchctl", a, { encoding: "utf8" })
const loaded = () => launchctl("print", TARGET).status === 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Stop the agent and wait until launchd has really let go of it (bootout returns early). */
async function unload() {
  if (!loaded()) return
  launchctl("bootout", TARGET)
  for (let i = 0; i < 20 && loaded(); i++) await sleep(250)
}

function currentPort() {
  if (!fs.existsSync(PLIST)) return null
  const m = /<key>API_PORT<\/key>\s*<string>(\d+)<\/string>/.exec(fs.readFileSync(PLIST, "utf8"))
  return m ? Number(m[1]) : null
}

async function health(port, waitMs = 0) {
  const until = Date.now() + waitMs
  do {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })
      if (r.ok) return await r.json()
    } catch {}
    if (Date.now() < until) await new Promise((r) => setTimeout(r, 500))
  } while (Date.now() < until)
  return null
}

function plist(port) {
  const env = {
    API_PORT: String(port),
    NODE_ENV: "production",
    PATH: `${path.dirname(process.execPath)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>${xml(path.join(ROOT, "server", "index.mjs"))}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${k}</key>\n    <string>${xml(v)}</string>`).join("\n")}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xml(LOG)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(LOG)}</string>
</dict>
</plist>
`
}

async function install() {
  const port = Number(opt("port", currentPort() ?? 5177))
  if (!flag("no-build")) {
    console.log("Building the web app…")
    execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" })
  } else if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    console.error("dist/ is missing. Run without --no-build.")
    process.exit(1)
  }
  await unload()
  fs.mkdirSync(path.dirname(PLIST), { recursive: true })
  fs.mkdirSync(path.dirname(LOG), { recursive: true })
  fs.writeFileSync(PLIST, plist(port))
  launchctl("enable", TARGET)
  // bootstrap can still fail for a moment after a bootout ("Input/output error"), so retry.
  let r
  for (let i = 0; i < 5; i++) {
    r = launchctl("bootstrap", DOMAIN, PLIST)
    if (r.status === 0) break
    await sleep(1000)
  }
  if (r.status !== 0) {
    console.error(`launchctl bootstrap failed: ${(r.stderr || r.stdout).trim()}`)
    process.exit(1)
  }
  const h = await health(port, 15000)
  if (!h) {
    console.error(`Installed, but the server did not answer on port ${port}. Last log lines:`)
    tail(15)
    process.exit(1)
  }
  console.log(`✓ Running as ${LABEL}: http://localhost:${port}`)
  console.log("  Starts at login and restarts by itself if it stops.")
  console.log(`  Logs: ${LOG}`)
}

async function uninstall() {
  await unload()
  if (fs.existsSync(PLIST)) fs.unlinkSync(PLIST)
  console.log(`✓ Removed ${LABEL}. Logs are kept at ${LOG}.`)
}

async function status() {
  if (!fs.existsSync(PLIST)) return console.log("Not installed. Run: npm run service install")
  const port = currentPort() ?? 5177
  const p = launchctl("print", TARGET)
  const state = /\bstate = (\S+)/.exec(p.stdout)?.[1] ?? "not loaded"
  const pid = /\bpid = (\d+)/.exec(p.stdout)?.[1]
  const runs = /\bruns = (\d+)/.exec(p.stdout)?.[1]
  const h = await health(port)
  console.log(`${LABEL}: ${state}${pid ? `, pid ${pid}` : ""}${runs ? `, started ${runs}×` : ""}`)
  console.log(`  http://localhost:${port}  ${h ? `answering, MT5 ${h.mt5?.connected ? "connected" : "not connected"}` : "not answering"}`)
  console.log(`  Logs: ${LOG}`)
}

async function restart() {
  if (!loaded()) return console.log("Not running. Run: npm run service install")
  launchctl("kickstart", "-k", TARGET)
  const port = currentPort() ?? 5177
  console.log((await health(port, 15000)) ? `✓ Restarted: http://localhost:${port}` : "Restarted, but the server is not answering yet. Check the logs.")
}

function tail(n = 40) {
  if (!fs.existsSync(LOG)) return console.log("No log yet.")
  console.log(fs.readFileSync(LOG, "utf8").trimEnd().split("\n").slice(-n).join("\n"))
}

const commands = { install, uninstall, status, restart, logs: () => tail(Number(opt("lines", 40))) }
if (!commands[cmd]) {
  console.error(`Unknown command "${cmd}". Use: install, status, restart, logs, uninstall`)
  process.exit(1)
}
await commands[cmd]()
