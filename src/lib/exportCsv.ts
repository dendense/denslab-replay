// Replay results as CSV. Each trade carries its spread assumption (MT5 bar spread or the manual
// value from Settings, with the points used at entry and exit), so two replays of the same day can
// be compared without guessing from screenshots.
import type { Position } from "@/replay/broker"

const iso = (t?: number) => (t ? new Date(t * 1000).toISOString().slice(0, 19).replace("T", " ") : "")
const cell = (v: unknown) => {
  const s = v == null ? "" : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const CSV_COLUMNS = [
  "id", "symbol", "side", "type", "lots", "open_time_utc", "entry", "sl", "tp", "close_time_utc", "exit", "exit_by",
  "pnl", "r", "session", "spread_source", "spread_entry_pts", "spread_exit_pts", "note",
] as const

export function tradesCsv(positions: Position[], symbol: string, digits: number): string {
  const px = (v?: number | null) => (v == null ? "" : v.toFixed(digits))
  const rows = positions
    .filter((p) => p.status === "closed")
    .sort((a, b) => (a.openTime ?? 0) - (b.openTime ?? 0))
    .map((p) => [
      p.id, symbol, p.side, p.type, p.lots, iso(p.openTime), px(p.entry), px(p.sl), px(p.tp), iso(p.closeTime), px(p.closePrice), p.reason,
      p.pnl?.toFixed(2), p.riskUsd ? (p.pnl! / p.riskUsd).toFixed(2) : "", p.session,
      p.spreadSrc ?? "unknown", p.spreadIn, p.spreadOut, p.note,
    ].map(cell).join(","))
  return [CSV_COLUMNS.join(","), ...rows].join("\n") + "\n"
}
