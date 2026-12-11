import { Database, History, Settings2, BarChart3, Split, Radio } from "lucide-react"
import { Button } from "@/components/ui/button"
import { StatusDot } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { AppConfig, Health, Tf } from "@/lib/api"
import { cn } from "@/lib/utils"
import { IndicatorMenu } from "@/components/IndicatorMenu"
import type { Indicators } from "@/components/SettingsDialog"

export function TopBar(p: {
  cfg: AppConfig
  symbol: string
  setSymbol: (s: string) => void
  tf: Tf
  setTf: (t: Tf) => void
  smt: boolean
  setSmt: (v: boolean) => void
  mode: "live" | "replay"
  onReplay: () => void
  onExitReplay: () => void
  onData: () => void
  onStats: () => void
  onSettings: () => void
  health: Health | null
  indicators: Indicators
  setIndicators: (v: Indicators) => void
}) {
  const primaries = Object.entries(p.cfg.symbols).filter(([, s]) => s.role === "primary")
  const pair = p.cfg.symbols[p.symbol]?.pair
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-card px-3 lg:gap-3">
      <div className="flex items-center gap-2 pr-1">
        <Logo />
        <span className="hidden text-[15px] font-bold tracking-tight xl:inline">
          denslab<span className="text-primary">·</span>replay
        </span>
      </div>

      <div className="flex items-center gap-1 rounded-xl bg-surface p-1" role="tablist" aria-label="Symbol">
        {primaries.map(([key, s]) => (
          <button
            key={key}
            role="tab"
            aria-selected={p.symbol === key}
            onClick={() => p.setSymbol(key)}
            className={cn(
              "flex h-8 flex-col justify-center rounded-lg px-3 text-left leading-none transition-colors",
              p.symbol === key ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="hidden text-[9px] font-semibold uppercase tracking-[0.08em] opacity-70 lg:block">{s.broker}</span>
            <span className="text-[13px] font-bold">{key}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center gap-0.5" role="group" aria-label="Timeframe">
        {p.cfg.timeframes.map((tf) => (
          <button key={tf} className="chip num" data-active={p.tf === tf} onClick={() => p.setTf(tf)}>
            {tf.replace("M", "").replace("H1", "1h").replace("H4", "4h").replace("D1", "1D").replace(/^(\d+)$/, "$1m")}
          </button>
        ))}
      </div>

      <Tooltip>
        <TooltipTrigger asChild>
          <button className="chip flex items-center gap-1.5" data-active={p.smt} onClick={() => p.setSmt(!p.smt)}>
            <Split className="size-3.5" /> SMT {pair && <span className="hidden font-mono text-[11px] opacity-70 lg:inline">vs {pair}</span>}
          </button>
        </TooltipTrigger>
        <TooltipContent>Show {pair} below and mark SMT divergence</TooltipContent>
      </Tooltip>

      <IndicatorMenu value={p.indicators} onChange={p.setIndicators} />

      <div className="ml-auto flex items-center gap-2">
        {p.mode === "live" ? (
          <Button size="sm" variant="highlight" onClick={p.onReplay} aria-label="Replay">
            <History /> <span className="hidden md:inline">Replay</span>
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={p.onExitReplay} aria-label="Back to live">
            <Radio /> <span className="hidden md:inline">Back to live</span>
          </Button>
        )}
        <Button size="icon-sm" variant="ghost" onClick={p.onStats} aria-label="Statistics">
          <BarChart3 />
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={p.onData} aria-label="Data and MT5">
          <Database />
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={p.onSettings} aria-label="Settings">
          <Settings2 />
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <button onClick={p.onData} className="flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[12px] font-semibold text-muted-foreground">
              <StatusDot tone={p.health?.mt5.connected ? "brand" : "destructive"} className="size-2" />
              MT5
            </button>
          </TooltipTrigger>
          <TooltipContent>{p.health?.mt5.connected ? "MetaTrader 5 connected" : p.health?.mt5.error ?? "Checking…"}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  )
}

function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="7" fill="var(--brand)" />
      <path d="M7 15.5V10M7 10h0M11 17V7M15 14V9.5M15 9.5h0" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <circle cx="18" cy="7" r="2" fill="var(--highlight)" />
    </svg>
  )
}
