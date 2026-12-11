import { useState } from "react"
import { Play, Pause, StepForward, SkipForward, SkipBack, Save, CalendarClock } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fmtTime } from "@/lib/time"
import { cn } from "@/lib/utils"

const SPEEDS = [1, 2, 4, 8, 16, 32]

function Btn(b: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; active?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          onClick={b.onClick}
          disabled={b.disabled}
          aria-label={b.label}
          className={cn("flex size-8 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-secondary disabled:opacity-40", b.active && "bg-highlight text-highlight-foreground hover:bg-highlight/90")}
        >
          {b.children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{b.label}</TooltipContent>
    </Tooltip>
  )
}

export function ReplayBar(p: {
  playing: boolean
  /** Extra space below the bar, in px, for indicator panes. */
  lift?: number
  setPlaying: (v: boolean) => void
  speed: number
  setSpeed: (v: number) => void
  cursor: number
  tzMin: number
  atEnd: boolean
  base: string
  onStep: (k: "base" | "bar") => void
  onBack: () => void
  canBack: boolean
  onJump: (t: number) => void
  onSave: () => void
  sessionName?: string
  range: { from: string; to: string }
}) {
  const [jumping, setJumping] = useState(false)
  const local = new Date((p.cursor + p.tzMin * 60) * 1000).toISOString().slice(0, 16)
  return (
    <div style={{ bottom: 40 + (p.lift ?? 0) }} className="absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-border bg-popover/95 p-1.5 shadow-raised backdrop-blur">
      <Btn label={p.playing ? "Pause (Space)" : "Play (Space)"} onClick={() => p.setPlaying(!p.playing)} disabled={p.atEnd} active={p.playing}>
        {p.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </Btn>
      <Btn label="Back one candle (←)" onClick={p.onBack} disabled={!p.canBack || p.playing}>
        <SkipBack className="size-4" />
      </Btn>
      <Btn label={`Step one ${p.base} bar (→)`} onClick={() => p.onStep("base")} disabled={p.atEnd || p.playing}>
        <StepForward className="size-4" />
      </Btn>
      <Btn label="Close the current candle (Shift+→)" onClick={() => p.onStep("bar")} disabled={p.atEnd || p.playing}>
        <SkipForward className="size-4" />
      </Btn>
      <div className="mx-1 flex items-center gap-0.5 rounded-lg bg-surface p-0.5" role="group" aria-label="Speed">
        {SPEEDS.map((s) => (
          <button key={s} onClick={() => p.setSpeed(s)} className={cn("num h-7 rounded-md px-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground", p.speed === s && "bg-secondary text-foreground")}>
            {s}x
          </button>
        ))}
      </div>
      {jumping ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            const v = new FormData(e.currentTarget).get("t") as string
            if (v) p.onJump(Date.parse(v + ":00Z") / 1000 - p.tzMin * 60)
            setJumping(false)
          }}
        >
          <input
            name="t"
            type="datetime-local"
            defaultValue={local}
            min={p.range.from + "T00:00"}
            max={p.range.to + "T23:59"}
            className="num h-8 rounded-lg border border-input bg-card px-2 text-[12px] text-foreground [color-scheme:dark]"
            autoFocus
          />
          <button type="submit" className="h-8 rounded-lg bg-primary px-2.5 text-[12px] font-semibold text-primary-foreground">Go</button>
        </form>
      ) : (
        <button onClick={() => setJumping(true)} className="num flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-highlight hover:bg-secondary">
          <CalendarClock className="size-3.5" />
          {fmtTime(p.cursor, p.tzMin)}
        </button>
      )}
      <div className="mx-0.5 h-5 w-px bg-border" />
      <Btn label={p.sessionName ? `Save "${p.sessionName}"` : "Save session"} onClick={p.onSave}>
        <Save className="size-4" />
      </Btn>
      {p.atEnd && <span className="px-2 text-[12px] text-muted-foreground">End of data</span>}
    </div>
  )
}
