// SQLite store for bars, drawings and replay sessions. Uses node:sqlite (Node 22.13+), so there is
// no native module to compile during install.
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { DATA_DIR } from "./config.mjs"

fs.mkdirSync(DATA_DIR, { recursive: true })
export const DB_FILE = process.env.REPLAY_DB || path.join(DATA_DIR, "replay.db")
export const db = new DatabaseSync(DB_FILE)

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 10000;
  CREATE TABLE IF NOT EXISTS bars (
    sym TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,
    o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL,
    v REAL NOT NULL DEFAULT 0, sp INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sym, tf, t)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT NOT NULL,
    created INTEGER NOT NULL, updated INTEGER NOT NULL, data TEXT NOT NULL
  );
`)

const upsert = db.prepare("INSERT OR REPLACE INTO bars (sym, tf, t, o, h, l, c, v, sp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")

/** rows: [t, o, h, l, c, v, sp][] */
export function putBars(sym, tf, rows) {
  if (!rows.length) return 0
  db.exec("BEGIN")
  try {
    for (const r of rows) upsert.run(sym, tf, r[0], r[1], r[2], r[3], r[4], r[5] || 0, r[6] || 0)
    db.exec("COMMIT")
  } catch (e) {
    db.exec("ROLLBACK")
    throw e
  }
  return rows.length
}

const qBefore = db.prepare("SELECT t, o, h, l, c, v, sp FROM bars WHERE sym = ? AND tf = ? AND t < ? ORDER BY t DESC LIMIT ?")
const qFrom = db.prepare("SELECT t, o, h, l, c, v, sp FROM bars WHERE sym = ? AND tf = ? AND t >= ? ORDER BY t ASC LIMIT ?")
const qRange = db.prepare("SELECT t, o, h, l, c, v, sp FROM bars WHERE sym = ? AND tf = ? AND t >= ? AND t < ? ORDER BY t ASC")
const toArr = (r) => [r.t, r.o, r.h, r.l, r.c, r.v, r.sp]

export function barsBefore(sym, tf, before, limit) {
  return qBefore.all(sym, tf, before, limit).reverse().map(toArr)
}
export function barsFrom(sym, tf, from, limit) {
  return qFrom.all(sym, tf, from, limit).map(toArr)
}
export function barsRange(sym, tf, from, to) {
  return qRange.all(sym, tf, from, to).map(toArr)
}

const qCov = db.prepare("SELECT sym, tf, COUNT(*) n, MIN(t) first, MAX(t) last FROM bars GROUP BY sym, tf")
export function coverage() {
  return qCov.all().map((r) => ({ ...r }))
}
const qLast = db.prepare("SELECT MAX(t) last FROM bars WHERE sym = ? AND tf = ?")
const qFirst = db.prepare("SELECT MIN(t) first FROM bars WHERE sym = ? AND tf = ?")
export const lastTime = (sym, tf) => qLast.get(sym, tf)?.last ?? null
export const firstTime = (sym, tf) => qFirst.get(sym, tf)?.first ?? null

const qGet = db.prepare("SELECT v FROM kv WHERE k = ?")
const qSet = db.prepare("INSERT OR REPLACE INTO kv (k, v, updated) VALUES (?, ?, ?)")
export function kvGet(k) {
  const r = qGet.get(k)
  return r ? JSON.parse(r.v) : null
}
export function kvSet(k, v) {
  qSet.run(k, JSON.stringify(v), Date.now())
}

const qSessions = db.prepare("SELECT id, name, symbol, created, updated, data FROM sessions ORDER BY updated DESC")
const qSession = db.prepare("SELECT id, name, symbol, created, updated, data FROM sessions WHERE id = ?")
const qSaveSession = db.prepare("INSERT OR REPLACE INTO sessions (id, name, symbol, created, updated, data) VALUES (?, ?, ?, ?, ?, ?)")
const qDelSession = db.prepare("DELETE FROM sessions WHERE id = ?")
const parseSession = (r) => ({ id: r.id, name: r.name, symbol: r.symbol, created: r.created, updated: r.updated, ...JSON.parse(r.data) })
export const listSessions = () => qSessions.all().map(parseSession)
export const getSession = (id) => { const r = qSession.get(id); return r ? parseSession(r) : null }
export function saveSession(s) {
  const { id, name, symbol, created, updated, ...data } = s
  void updated
  qSaveSession.run(id, name || "Session", symbol, created || Date.now(), Date.now(), JSON.stringify(data))
  return getSession(id)
}
export const deleteSession = (id) => qDelSession.run(id)
