import { Activity } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FVG_TFS, type Indicators } from "@/components/SettingsDialog"

export const EMA_COLORS: Record<50 | 100 | 200, string> = { 50: "#19a3a4", 100: "#456ed1", 200: "#ca449a" }

const Swatch = ({ color }: { color: string }) => <span className="ml-auto h-0.5 w-4 rounded" style={{ background: color }} />

export function IndicatorMenu(p: { value: Indicators; onChange: (v: Indicators) => void }) {
  const v = p.value
  const on = [v.ema50, v.ema100, v.ema200, v.macd, v.rsi, ...FVG_TFS.map((t) => v.fvg[t]), v.ifvg.on].filter(Boolean).length
  const set = (patch: Partial<Indicators>) => p.onChange({ ...v, ...patch })
  const setIfvg = (patch: Partial<Indicators["ifvg"]>) => set({ ifvg: { ...v.ifvg, ...patch } })
  // Keep the menu open while toggling several items.
  const keep = (e: Event) => e.preventDefault()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="chip flex items-center gap-1.5" data-active={on > 0} aria-label="Indicators">
          <Activity className="size-3.5" />
          <span className="hidden lg:inline">Indicators</span>
          {on > 0 && <span className="num rounded bg-soft px-1 text-[10px] text-soft-foreground">{on}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>Moving averages</DropdownMenuLabel>
        {([50, 100, 200] as const).map((n) => (
          <DropdownMenuCheckboxItem key={n} checked={v[`ema${n}`]} onSelect={keep} onCheckedChange={(c) => set({ [`ema${n}`]: !!c } as Partial<Indicators>)}>
            EMA {n} <Swatch color={EMA_COLORS[n]} />
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Oscillators</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={v.macd} onSelect={keep} onCheckedChange={(c) => set({ macd: !!c })}>
          MACD <span className="num ml-auto text-[11px] text-muted-foreground">12 26 9</span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={v.rsi} onSelect={keep} onCheckedChange={(c) => set({ rsi: !!c })}>
          RSI <span className="num ml-auto text-[11px] text-muted-foreground">14</span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Fair value gaps</DropdownMenuLabel>
        {FVG_TFS.map((t) => (
          <DropdownMenuCheckboxItem key={t} checked={v.fvg[t]} onSelect={keep} onCheckedChange={(c) => set({ fvg: { ...v.fvg, [t]: !!c } })}>
            FVG {t.replace("M", "").replace("H1", "1H").replace("H4", "4H")}{t.startsWith("M") ? "M" : ""}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Setup checklist</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={v.ifvg.on} onSelect={keep} onCheckedChange={(c) => setIfvg({ on: !!c })}>
          IFVG setups <span className="num ml-auto text-[11px] text-muted-foreground">M1–H1</span>
        </DropdownMenuCheckboxItem>
        {v.ifvg.on && (
          <>
            <DropdownMenuCheckboxItem checked={v.ifvg.requireHtf} onSelect={keep} onCheckedChange={(c) => setIfvg({ requireHtf: !!c })}>
              Require HTF delivery
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={v.ifvg.requireSmt} onSelect={keep} onCheckedChange={(c) => setIfvg({ requireSmt: !!c })}>
              Require SMT
            </DropdownMenuCheckboxItem>
            {([["long", "Long only"], ["short", "Short only"]] as const).map(([b, l]) => (
              <DropdownMenuCheckboxItem key={b} checked={v.ifvg.bias === b} onSelect={keep} onCheckedChange={(c) => setIfvg({ bias: c ? b : "both" })}>
                {l}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
