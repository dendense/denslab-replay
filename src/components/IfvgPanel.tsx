import { useState } from "react"
import { Check, ChevronDown, Minus, X } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Check as CheckState, Checklist, IfvgSetup, SetupStatus } from "@/lib/ifvg"
import { fmtPrice, fmtTime } from "@/lib/time"
import { cn } from "@/lib/utils"

export const IFVG_COLORS = { long: "#4c8dff", short: "#e24942", stopped: "#797f7d", be: "#ff9a1f", tp: "#c3cbc9", liquidity: "rgba(154,168,165,0.6)" }

const STATUS: Record<SetupStatus, string> = { active: "Active", tp1: "TP1 hit", tp2: "TP2 hit", stopped: "Stopped", replaced: "Replaced" }

/** Checklist and status of the newest IFVG setup, at the top left so the newest candles stay clear. */
export function IfvgPanel(p: {
  setup: IfvgSetup | null
  /** False on timeframes above H1. */
  supported: boolean
  /** Correlated symbol on screen, or null when the SMT chart is off. */
  pair: string | null
  digits: number
  tzMin: number
  lots: number | null
  riskPct: number
}) {
  const [open, setOpen] = useState(true)
  const s = p.setup
  const f = (v: number | null) => (v == null ? "–" : fmtPrice(v, p.digits))
  const rows: [keyof Checklist, string, string][] = [
    ["sweep", "Liquidity Sweep", s ? `${s.sweep.label} ${f(s.sweep.price)} was taken at ${fmtTime(s.sweep.time, p.tzMin, false)}.` : "Price takes a swing, session or previous-day high or low."],
    ["htf", "HTF PDA Delivery", s?.htfTf ? `Price tapped an open ${s.htfTf} gap.` : "Price taps an open M15, M30, H1 or H4 gap in the trade direction."],
    ["volume", "Volume", `Inversion candle against the average of the 20 before it${s?.volRatio != null ? `: ${s.volRatio.toFixed(2)}×` : ""}. MT5 tick volume.`],
    ["ifvg", "IFVG", s ? `Closed through the gap ${f(s.gap.bottom)} – ${f(s.gap.top)}.` : "A candle closes through the gap within 15 candles of the sweep."],
    ["targets", "Clear Targets", `TP1 and TP2 exist and TP1 is at least 1R away${s?.rr1 != null ? ` (${s.rr1.toFixed(2)}R)` : ""}.`],
    ["smt", p.pair ? `SMT w/ ${p.pair}` : "SMT", p.pair ? `${p.pair} did not take its own matching high or low.` : "Turn on the SMT chart to check this."],
  ]
  return (
    <section
      aria-label="IFVG checklist"
      className="absolute left-3 top-14 z-10 w-[212px] overflow-hidden rounded-lg border border-border bg-popover/95 text-[11px] shadow-raised backdrop-blur"
    >
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-2.5 py-1.5 hover:bg-secondary">
        <span className="text-[12px] font-bold" style={{ color: s ? (s.status === "stopped" ? IFVG_COLORS.stopped : IFVG_COLORS[s.dir]) : undefined }}>
          {s ? (s.dir === "long" ? "Long" : "Short") : "IFVG"}
        </span>
        <span className="num text-muted-foreground">{s ? fmtTime(s.closed, p.tzMin).slice(5) : ""}</span>
        <span className="ml-auto font-semibold text-foreground">{s ? STATUS[s.status] : p.supported ? "Waiting" : "Use M1–H1"}</span>
        <ChevronDown className={cn("size-3 text-muted-foreground transition-transform", !open && "rotate-180")} />
      </button>
      {open && (
        <>
          <table className="w-full border-t border-border">
            <thead>
              <tr className="text-muted-foreground">
                <th className="px-2.5 py-1 text-left font-semibold">Checklist</th>
                <th className="w-14 border-l border-border py-1 text-center font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([k, label, hint]) => (
                <tr key={k} className="border-t border-border">
                  <td className="px-2.5 py-1">
                    <Tooltip>
                      <TooltipTrigger asChild><span tabIndex={0} className="cursor-help text-foreground">{label}</span></TooltipTrigger>
                      <TooltipContent side="left">{hint}</TooltipContent>
                    </Tooltip>
                  </td>
                  <td className="border-l border-border py-1"><Mark v={s ? s.checks[k] : null} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {s && (
            <dl className="num grid grid-cols-[auto_1fr_auto_1fr] gap-x-2 gap-y-0.5 border-t border-border px-2.5 py-1.5 text-muted-foreground">
              {([["In", s.entry], ["SL", s.sl], ["BE", s.be], ["TP1", s.tp1], ["Lot", null], ["TP2", s.tp2]] as const).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt>{k}</dt>
                  <dd className="text-right text-foreground" title={k === "Lot" ? `${p.riskPct}% risk at this stop` : undefined}>{k === "Lot" ? p.lots?.toFixed(2) ?? "–" : f(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </section>
  )
}

function Mark({ v }: { v: CheckState }) {
  if (v == null) return <Minus role="img" aria-label="Not checked" className="mx-auto size-3.5 text-muted-foreground" />
  return v
    ? <Check role="img" aria-label="Met" strokeWidth={3} className="mx-auto size-3.5 text-[#24ab7e]" />
    : <X role="img" aria-label="Not met" strokeWidth={3} className="mx-auto size-3.5 text-[#e24942]" />
}
