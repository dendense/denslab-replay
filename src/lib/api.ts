export type Tf = "M1" | "M3" | "M5" | "M15" | "M30" | "H1" | "H4" | "D1"

export const TF_SEC: Record<Tf, number> = { M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }
export const TF_ORDER: Tf[] = ["M1", "M3", "M5", "M15", "M30", "H1", "H4", "D1"]

export interface Bar {
  time: number // UTC seconds, bar open
  open: number
  high: number
  low: number
  close: number
  volume: number
  spread: number // points
}

export interface SymbolInfo {
  broker: string
  label: string
  digits: number
  contractSize: number
  pair: string
  role: "primary" | "smt"
}

export interface AppConfig {
  symbols: Record<string, SymbolInfo>
  timeframes: Tf[]
  range: { from: string; to: string }
  source: string
}

export interface Coverage {
  sym: string
  tf: Tf
  n: number
  first: number
  last: number
}

export interface Health {
  ok: boolean
  mt5: { connected: boolean; error?: string; server?: { name?: string; version?: string } | null }
  db: string
}

export interface SyncJob {
  running: boolean
  error: string | null
  current: { symbol: string; tf: Tf; at: number } | null
  done: number
  total: number
  added: number
  startedAt: number
  finishedAt: number
  log: { at: number; msg: string }[]
  plan?: { symbol: string; tf: Tf; spans: [number, number][] }[]
}

type Row = [number, number, number, number, number, number, number]
const toBar = (r: Row): Bar => ({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5], spread: r[6] })

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body as T
}

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")

export const api = {
  health: () => req<Health>("/api/health"),
  config: () => req<AppConfig>("/api/config"),
  coverage: () => req<Coverage[]>("/api/coverage"),
  barsBefore: async (symbol: string, tf: Tf, before?: number, limit = 1500) =>
    (await req<{ rows: Row[] }>(`/api/bars?${qs({ symbol, tf, before, limit })}`)).rows.map(toBar),
  barsFrom: async (symbol: string, tf: Tf, from: number, limit = 3000) =>
    (await req<{ rows: Row[] }>(`/api/bars?${qs({ symbol, tf, from, limit })}`)).rows.map(toBar),
  barsRange: async (symbol: string, tf: Tf, from: number, to: number) =>
    (await req<{ rows: Row[] }>(`/api/bars?${qs({ symbol, tf, from, to })}`)).rows.map(toBar),
  latest: async (symbol: string, tf: Tf, since?: number) => {
    const r = await req<{ rows: Row[]; live: boolean; error: string | null }>(`/api/latest?${qs({ symbol, tf, since })}`)
    return { bars: r.rows.map(toBar), live: r.live, error: r.error }
  },
  syncStatus: () => req<SyncJob>("/api/sync"),
  syncStart: (symbols?: string[], timeframes?: Tf[]) => req<{ started: boolean }>("/api/sync", { method: "POST", body: JSON.stringify({ symbols, timeframes }) }),
  syncCancel: () => req("/api/sync", { method: "DELETE" }),
  kvGet: async <T,>(key: string) => (await req<{ value: T | null }>(`/api/kv/${encodeURIComponent(key)}`)).value,
  kvSet: (key: string, value: unknown) => req(`/api/kv/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify({ value }) }),
  sessions: () => req<SessionSummary[]>("/api/sessions"),
  session: (id: string) => req<SavedSession>(`/api/sessions/${encodeURIComponent(id)}`),
  saveSession: (s: SavedSession) => req<SavedSession>(`/api/sessions/${encodeURIComponent(s.id)}`, { method: "PUT", body: JSON.stringify(s) }),
  deleteSession: (id: string) => req(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
}

export interface SessionSummary {
  id: string
  name: string
  symbol: string
  created: number
  updated: number
  tradeCount: number
  cursor?: number
}

export interface SavedSession {
  id: string
  name: string
  symbol: string
  created?: number
  updated?: number
  tf: Tf
  cursor: number
  startCursor: number
  account: import("@/replay/broker").AccountState
  notes?: string
}
