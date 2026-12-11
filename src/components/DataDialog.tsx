import { useEffect, useState } from "react"
import { RefreshCw, Square } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Badge, StatusDot } from "@/components/ui/badge"
import { api, type AppConfig, type Coverage, type Health, type SyncJob, type Tf } from "@/lib/api"
import { cn } from "@/lib/utils"

const d10 = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)

export function DataDialog(p: {
  open: boolean
  onOpenChange: (o: boolean) => void
  cfg: AppConfig
  coverage: Coverage[]
  health: Health | null
  onSynced: () => void
}) {
  const [job, setJob] = useState<SyncJob | null>(null)
  const [syms, setSyms] = useState<string[]>(Object.keys(p.cfg.symbols))
  const [tfs, setTfs] = useState<Tf[]>(p.cfg.timeframes.filter((t) => t !== "M1"))
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!p.open) return
    let alive = true
    let wasRunning = false
    const poll = async () => {
      try {
        const j = await api.syncStatus()
        if (!alive) return
        setJob(j)
        if (wasRunning && !j.running) p.onSynced()
        wasRunning = j.running
      } catch { /* ignore */ }
    }
    poll()
    const id = setInterval(poll, 1000)
    return () => { alive = false; clearInterval(id) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.open])

  const start = async () => {
    setErr(null)
    try { await api.syncStart(syms, tfs) } catch (e) { setErr((e as Error).message) }
  }
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const cov = (s: string, tf: Tf) => p.coverage.find((c) => c.sym === s && c.tf === tf)
  const pct = job?.total ? (job.done / job.total) * 100 : 0
  const connected = p.health?.mt5.connected

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Data and MetaTrader 5</DialogTitle>
          <DialogDescription>
            Bars come from your MT5 terminal through its built-in MCP server and are stored locally in SQLite. Range {p.cfg.range.from} → {p.cfg.range.to}.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-sm">
          <StatusDot tone={connected ? "brand" : "destructive"} className="size-2.5" />
          <div className="flex-1">
            <div className="font-semibold">{connected ? "MetaTrader 5 connected" : "MetaTrader 5 not reachable"}</div>
            <div className="text-[12px] text-muted-foreground">
              {connected ? `${p.health?.mt5.server?.name ?? "MCP"} ${p.health?.mt5.server?.version ?? ""}` : p.health?.mt5.error ?? "Checking…"}
            </div>
          </div>
          {!connected && <span className="max-w-[260px] text-[12px] text-muted-foreground">Open MT5, then Tools → Options → MCP: enable the server. Run <code className="num">npm run setup</code> to save the token.</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="num w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="py-1.5 pr-3 font-semibold">Symbol</th>
                {p.cfg.timeframes.map((tf) => (
                  <th key={tf} className="px-2 py-1.5 font-semibold">
                    <button onClick={() => setTfs(toggle(tfs, tf))} className={cn("rounded px-1.5", tfs.includes(tf) ? "bg-soft text-soft-foreground" : "hover:bg-secondary")}>{tf}</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(p.cfg.symbols).map(([s, info]) => (
                <tr key={s} className="border-t border-border">
                  <td className="py-2 pr-3">
                    <button onClick={() => setSyms(toggle(syms, s))} className={cn("flex flex-col rounded-md px-1.5 py-0.5 text-left", syms.includes(s) ? "bg-soft text-soft-foreground" : "hover:bg-secondary")}>
                      <span className="font-sans font-semibold">{s}</span>
                      <span className="text-[10px] opacity-70">{info.broker}</span>
                    </button>
                  </td>
                  {p.cfg.timeframes.map((tf) => {
                    const c = cov(s, tf)
                    return (
                      <td key={tf} className="px-2 py-2 align-top">
                        {c ? (
                          <div className="leading-tight">
                            <div className="text-foreground">{c.n.toLocaleString()}</div>
                            <div className="text-[10px] text-muted-foreground">{d10(c.first)}</div>
                            <div className="text-[10px] text-muted-foreground">{d10(c.last)}</div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {job?.running ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12px]">
              <span>
                Syncing <b>{job.current?.symbol} {job.current?.tf}</b> {job.current && d10(job.current.at)}
              </span>
              <span className="num text-muted-foreground">{pct.toFixed(1)}% · +{job.added.toLocaleString()} bars</span>
            </div>
            <Progress value={pct} />
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => api.syncCancel()}>
                <Square /> Stop
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={start} disabled={!connected || !syms.length || !tfs.length}>
              <RefreshCw /> Sync {syms.length} symbols × {tfs.length} timeframes
            </Button>
            {tfs.includes("M1") && <Badge variant="warning">M1 for 7 years is ~2.5M bars per symbol</Badge>}
            {job?.error && <span className="text-[12px] text-destructive">{job.error}</span>}
            {err && <span className="text-[12px] text-destructive">{err}</span>}
            {!job?.error && job?.finishedAt ? <span className="text-[12px] text-muted-foreground">Last sync added {job.added.toLocaleString()} bars</span> : null}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">
          Sync is resumable: it fetches only what is missing. Replay builds the forming candle from the lowest timeframe you have, so syncing M1 or M5 makes candles grow smoothly.
        </p>
      </DialogContent>
    </Dialog>
  )
}
