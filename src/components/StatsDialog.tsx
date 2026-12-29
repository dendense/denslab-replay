import { useEffect, useState } from "react"
import { Trash2, FolderOpen, Download } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { api, type SessionSummary } from "@/lib/api"
import * as broker from "@/replay/broker"
import { fmtMoney, fmtPrice, fmtTime, sessionsOn } from "@/lib/time"
import { cn } from "@/lib/utils"
import { tradesCsv } from "@/lib/exportCsv"

/** A session's hours in the chart time zone, US winter then summer; "Off" is what is left of the day. */
function sessionHours(name: string, tzMin: number) {
  return [Date.UTC(2026, 0, 15), Date.UTC(2026, 6, 15)]
    .map((day) => {
      const all = sessionsOn(day / 1000)
      const x = all.find((s) => s.name === name) ?? { from: all[2].to, to: all[0].from }
      return `${fmtTime(x.from, tzMin, false)}–${fmtTime(x.to, tzMin, false)}`
    })
    .join(" / ")
}

export function StatsDialog(p: {
  open: boolean
  onOpenChange: (o: boolean) => void
  account: broker.AccountState
  symbol: string
  digits: number
  tzMin: number
  onLoadSession: (id: string) => void
  currentSession?: string
}) {
  const s = broker.stats(p.account)
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const reload = () => api.sessions().then(setSessions).catch(() => {})
  useEffect(() => { if (p.open) reload() }, [p.open])
  const closed = p.account.positions.filter((x) => x.status === "closed").sort((a, b) => b.closeTime! - a.closeTime!)
  const exportCsv = () => {
    const first = closed.reduce((t, x) => Math.min(t, x.openTime ?? Infinity), Infinity)
    const day = new Date((Number.isFinite(first) ? first : Date.now() / 1000) * 1000).toISOString().slice(0, 10)
    const url = URL.createObjectURL(new Blob([tradesCsv(p.account.positions, p.symbol, p.digits)], { type: "text/csv" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `replay-${p.symbol}-${day}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Backtest statistics</DialogTitle>
          <DialogDescription>Results on {p.symbol} (the current replay, or the paper account in live mode), and your saved sessions.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="stats">
          <div className="flex items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="stats">Statistics</TabsTrigger>
              <TabsTrigger value="trades">Trades {closed.length}</TabsTrigger>
              <TabsTrigger value="sessions">Sessions {sessions.length}</TabsTrigger>
            </TabsList>
            <Button size="sm" variant="secondary" onClick={exportCsv} disabled={!closed.length}>
              <Download className="size-3.5" /> Export CSV
            </Button>
          </div>

          <TabsContent value="stats" className="mt-4 flex flex-col gap-4">
            <div className="grid grid-cols-4 gap-2">
              <Tile k="Net profit" v={fmtMoney(s.net)} tone={s.net >= 0 ? "up" : "down"} />
              <Tile k="Win rate" v={`${(s.winRate * 100).toFixed(1)}%`} sub={`${s.wins}W / ${s.losses}L`} />
              <Tile k="Profit factor" v={Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"} />
              <Tile k="Avg R" v={s.avgR == null ? "–" : s.avgR.toFixed(2)} sub={`Expectancy ${fmtMoney(s.expectancy)}`} />
              <Tile k="Max drawdown" v={fmtMoney(-s.maxDrawdown)} sub={`${(s.maxDrawdownPct * 100).toFixed(1)}%`} tone="down" />
              <Tile k="Gross win" v={fmtMoney(s.grossWin)} />
              <Tile k="Gross loss" v={fmtMoney(-s.grossLoss)} />
              <Tile k="Return" v={`${(((p.account.balance - p.account.startBalance) / p.account.startBalance) * 100).toFixed(2)}%`} />
            </div>
            <Equity points={s.equity.map((e) => e.value)} />
            <table className="num w-full text-[12px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-1 font-semibold">Session (US winter / summer)</th>
                  <th className="py-1 font-semibold">Trades</th>
                  <th className="py-1 font-semibold">Win rate</th>
                  <th className="py-1 text-right font-semibold">Net</th>
                </tr>
              </thead>
              <tbody>
                {(Object.entries(s.bySession) as [string, { trades: number; net: number; wins: number }][]).map(([k, v]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="py-1.5 font-sans">{k} <span className="text-muted-foreground">{sessionHours(k, p.tzMin)}</span></td>
                    <td>{v.trades}</td>
                    <td>{v.trades ? `${((v.wins / v.trades) * 100).toFixed(0)}%` : "–"}</td>
                    <td className={cn("text-right", v.net > 0 && "text-[#24ab7e]", v.net < 0 && "text-destructive")}>{fmtMoney(v.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabsContent>

          <TabsContent value="trades" className="mt-4 max-h-[420px] overflow-y-auto">
            <table className="num w-full text-[12px]">
              <thead className="sticky top-0 bg-card">
                <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-1 font-semibold">#</th>
                  <th className="font-semibold">Side</th>
                  <th className="font-semibold">Open</th>
                  <th className="font-semibold">Entry</th>
                  <th className="font-semibold">Exit</th>
                  <th className="font-semibold">Exit by</th>
                  <th className="font-semibold">Spread</th>
                  <th className="text-right font-semibold">R</th>
                  <th className="text-right font-semibold">P/L</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((x) => (
                  <tr key={x.id} className="border-t border-border">
                    <td className="py-1.5">{x.id}</td>
                    <td className={x.side === "buy" ? "text-primary" : "text-highlight"}>{x.side} {x.lots}</td>
                    <td>{x.openTime ? fmtTime(x.openTime, p.tzMin) : "–"}</td>
                    <td>{fmtPrice(x.entry, p.digits)}</td>
                    <td>{x.closePrice != null ? fmtPrice(x.closePrice, p.digits) : "–"}</td>
                    <td>{x.reason}</td>
                    <td className="text-muted-foreground">{spreadText(x)}</td>
                    <td className="text-right">{x.riskUsd ? (x.pnl! / x.riskUsd).toFixed(2) : "–"}</td>
                    <td className={cn("text-right", x.pnl! >= 0 ? "text-[#24ab7e]" : "text-destructive")}>{fmtMoney(x.pnl!)}</td>
                  </tr>
                ))}
                {!closed.length && <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">No closed trades yet</td></tr>}
              </tbody>
            </table>
          </TabsContent>

          <TabsContent value="sessions" className="mt-4 max-h-[420px] overflow-y-auto">
            <ul className="flex flex-col divide-y divide-border text-sm">
              {sessions.map((x) => (
                <li key={x.id} className="flex items-center gap-3 py-2">
                  <div className="flex-1">
                    <div className="font-semibold">{x.name} {x.id === p.currentSession && <span className="ml-1 text-[11px] text-primary">current</span>}</div>
                    <div className="num text-[11px] text-muted-foreground">{x.symbol} · {x.tradeCount} trades · saved {new Date(x.updated).toLocaleString()}</div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => { p.onLoadSession(x.id); p.onOpenChange(false) }}>
                    <FolderOpen /> Open
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${x.name}`} onClick={async () => { if (window.confirm(`Delete "${x.name}"?`)) { await api.deleteSession(x.id); reload() } }}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
              {!sessions.length && <li className="py-8 text-center text-muted-foreground">No saved sessions. Use the save button in the replay bar.</li>}
            </ul>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

function Tile(p: { k: string; v: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-2xl bg-surface p-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{p.k}</div>
      <div className={cn("num mt-0.5 text-[17px] font-semibold", p.tone === "up" && "text-[#24ab7e]", p.tone === "down" && "text-destructive")}>{p.v}</div>
      {p.sub && <div className="num text-[11px] text-muted-foreground">{p.sub}</div>}
    </div>
  )
}

function Equity(p: { points: number[] }) {
  if (p.points.length < 2) {
    return <div className="grid h-32 place-items-center rounded-2xl bg-surface text-[12px] text-muted-foreground">The equity curve appears after the first closed trade.</div>
  }
  const W = 700
  const H = 128
  const min = Math.min(...p.points)
  const max = Math.max(...p.points)
  const span = max - min || 1
  const xy = p.points.map((v, i) => [(i / (p.points.length - 1)) * W, H - 8 - ((v - min) / span) * (H - 16)])
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("")
  const up = p.points[p.points.length - 1] >= p.points[0]
  const col = up ? "#24ab7e" : "#e24942"
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full rounded-2xl bg-surface" preserveAspectRatio="none" role="img" aria-label="Equity curve">
      <path d={`${d}L${W},${H}L0,${H}Z`} fill={col} opacity={0.12} />
      <path d={d} fill="none" stroke={col} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** "MT5 20/23" (points at entry/exit) or "manual 200". */
function spreadText(x: broker.Position) {
  if (!x.spreadSrc) return "–"
  const pts = x.spreadIn === x.spreadOut || x.spreadOut == null ? `${x.spreadIn}` : `${x.spreadIn}/${x.spreadOut}`
  return `${x.spreadSrc === "mt5" ? "MT5" : x.spreadSrc} ${pts}`
}
