import { useEffect, useState } from "react"
import { Undo2, Redo2 } from "lucide-react"
import { fmtTime, sessionOf } from "@/lib/time"
import { cn } from "@/lib/utils"

export function StatusBar(p: {
  mode: "live" | "replay"
  cursor: number
  tzMin: number
  live: boolean
  base?: string
  info?: string
  onUndo: () => void
  onRedo: () => void
}) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(id)
  }, [])
  const t = p.mode === "replay" ? p.cursor : now
  const tz = p.tzMin === 0 ? "UTC" : `UTC${p.tzMin > 0 ? "+" : "−"}${Math.abs(p.tzMin / 60)}`
  const session = sessionOf(t)
  return (
    <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-border bg-card px-2 text-[12px] text-muted-foreground">
      <div className="flex items-center gap-0.5">
        <button className="flex size-6 items-center justify-center rounded-md hover:bg-secondary hover:text-foreground" onClick={p.onUndo} aria-label="Undo (Ctrl+Z)">
          <Undo2 className="size-3.5" />
        </button>
        <button className="flex size-6 items-center justify-center rounded-md hover:bg-secondary hover:text-foreground" onClick={p.onRedo} aria-label="Redo (Ctrl+Shift+Z)">
          <Redo2 className="size-3.5" />
        </button>
      </div>
      {p.info && <span className="truncate">{p.info}</span>}
      <div className="ml-auto flex items-center gap-3">
        {p.mode === "replay" && p.base && <span className="num">step {p.base}</span>}
        <span className={cn("rounded px-1.5 py-px text-[11px] font-semibold", session === "New York" ? "bg-info text-info-foreground" : session === "London" ? "bg-soft text-soft-foreground" : session === "Asia" ? "bg-warning text-warning-foreground" : "bg-secondary")}>
          {session}
        </span>
        <span className="num text-foreground">{tz}</span>
        <span className={cn("num", p.mode === "replay" ? "text-highlight" : "text-foreground")}>
          {p.mode === "replay" ? "▶ " : ""}
          {fmtTime(t, p.tzMin)}
          {p.mode === "live" ? `:${String(new Date(now * 1000).getUTCSeconds()).padStart(2, "0")}` : ""}
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("size-1.5 rounded-full", p.live ? "bg-brand" : "bg-muted-foreground/50")} />
          {p.mode === "replay" ? "Replay" : p.live ? "Live" : "Offline"}
        </span>
      </div>
    </footer>
  )
}
