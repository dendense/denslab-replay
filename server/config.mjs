// Loads config.json (falls back to config.example.json) and a few keys from .env.
// Only the keys listed in ENV_KEYS are read from .env, so nothing else leaks into process.env.
import fs from "node:fs"
import path from "node:path"

export const ROOT = path.resolve(import.meta.dirname, "..")
export const DATA_DIR = path.join(ROOT, "data")
const CONFIG_FILE = path.join(ROOT, "config.json")
const EXAMPLE_FILE = path.join(ROOT, "config.example.json")
const ENV_FILE = path.join(ROOT, ".env")
const ENV_KEYS = ["MT5_MCP_TOKEN", "API_PORT", "WEB_PORT"]

export const TF_SEC = { M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }

export function readEnvFile() {
  const out = {}
  let raw = ""
  try { raw = fs.readFileSync(ENV_FILE, "utf8") } catch { return out }
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=(.*)$/)
    if (m && ENV_KEYS.includes(m[1])) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "")
  }
  return out
}

export function env(key, fallback) {
  if (process.env[key]) return process.env[key]
  const v = readEnvFile()[key]
  return v === undefined || v === "" ? fallback : v
}

export function loadConfig() {
  const file = fs.existsSync(CONFIG_FILE) ? CONFIG_FILE : EXAMPLE_FILE
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"))
  cfg.timeframes = (cfg.timeframes || Object.keys(TF_SEC)).filter((tf) => TF_SEC[tf])
  cfg.fromSec = Math.floor(Date.parse(cfg.range.from + "T00:00:00Z") / 1000)
  cfg.toSec = Math.floor(Date.parse(cfg.range.to + "T23:59:59Z") / 1000)
  cfg.source = path.basename(file)
  return cfg
}

export function saveConfig(cfg) {
  const { fromSec, toSec, source, ...rest } = cfg
  void fromSec; void toSec; void source
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(rest, null, 2) + "\n")
}

export function writeEnvKey(key, value) {
  let raw = ""
  try { raw = fs.readFileSync(ENV_FILE, "utf8") } catch { /* new file */ }
  const line = `${key}=${value}`
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=.*$`, "m")
  raw = re.test(raw) ? raw.replace(re, line) : (raw && !raw.endsWith("\n") ? raw + "\n" : raw) + line + "\n"
  fs.writeFileSync(ENV_FILE, raw, { mode: 0o600 })
}
