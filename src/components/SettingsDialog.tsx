import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { AppConfig, Tf } from "@/lib/api"
import type { CANDLE_THEMES } from "@/chart/controller"

export type FvgTf = "M15" | "M30" | "H1" | "H4"
export const FVG_TFS: FvgTf[] = ["M15", "M30", "H1", "H4"]

export interface IfvgSettings {
  on: boolean
  requireHtf: boolean
  requireSmt: boolean
  bias: "both" | "long" | "short"
}

export interface Indicators {
  ema50: boolean
  ema100: boolean
  ema200: boolean
  macd: boolean
  rsi: boolean
  fvg: Record<FvgTf, boolean>
  /** Minimum gap height as a multiple of ATR(14) on the gap's timeframe; 0 shows all. */
  fvgMinAtr: number
  /** IFVG setups with the checklist box. */
  ifvg: IfvgSettings
}

export const DEFAULT_INDICATORS: Indicators = {
  ema50: false,
  ema100: false,
  ema200: false,
  macd: false,
  rsi: false,
  fvg: { M15: false, M30: false, H1: false, H4: false },
  fvgMinAtr: 0.5,
  ifvg: { on: false, requireHtf: true, requireSmt: false, bias: "both" },
}

export interface Settings {
  indicators: Indicators
  candles: keyof typeof CANDLE_THEMES
  tzMin: number
  sessions: boolean
  smtStrength: number
  balance: number
  riskPct: number
  spreadMode: "bar" | "fixed"
  fixedSpread: Record<string, number>
  maxBase: Tf
}

export const DEFAULT_SETTINGS: Settings = {
  indicators: DEFAULT_INDICATORS,
  candles: "openmarket",
  tzMin: 0,
  sessions: true,
  smtStrength: 5,
  balance: 10000,
  riskPct: 1,
  spreadMode: "bar",
  fixedSpread: {},
  maxBase: "M1",
}

const TZ = [
  { v: -300, l: "New York (UTC−5)" },
  { v: -240, l: "New York DST (UTC−4)" },
  { v: 0, l: "UTC" },
  { v: 60, l: "London BST (UTC+1)" },
  { v: 120, l: "UTC+2 (broker time)" },
  { v: 180, l: "UTC+3 (broker DST)" },
  { v: 420, l: "Jakarta WIB (UTC+7)" },
  { v: 480, l: "Singapore (UTC+8)" },
  { v: 540, l: "Tokyo (UTC+9)" },
]

/** Saved settings merged over the defaults, so keys added later start at their default. */
export function mergeSettings(saved: Partial<Settings> | null): Settings {
  if (!saved) return DEFAULT_SETTINGS
  const ind = saved.indicators
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    indicators: { ...DEFAULT_INDICATORS, ...ind, fvg: { ...DEFAULT_INDICATORS.fvg, ...ind?.fvg }, ifvg: { ...DEFAULT_INDICATORS.ifvg, ...ind?.ifvg } },
  }
}

export function SettingsDialog(p: { open: boolean; onOpenChange: (o: boolean) => void; settings: Settings; setSettings: (s: Settings) => void; cfg: AppConfig }) {
  const s = p.settings
  const set = (patch: Partial<Settings>) => p.setSettings({ ...s, ...patch })
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Saved in the local database.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[140px_1fr] items-center gap-x-4 gap-y-3 text-sm">
          <Label>Candles</Label>
          <Select value={s.candles} onValueChange={(v) => set({ candles: v as Settings["candles"] })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="openmarket">OpenMarket (light / orange)</SelectItem>
              <SelectItem value="classic">Classic (green / red)</SelectItem>
              <SelectItem value="hollow">Hollow up</SelectItem>
            </SelectContent>
          </Select>

          <Label>Time zone</Label>
          <Select value={String(s.tzMin)} onValueChange={(v) => set({ tzMin: Number(v) })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {TZ.map((z) => <SelectItem key={z.v} value={String(z.v)}>{z.l}</SelectItem>)}
            </SelectContent>
          </Select>

          <Label htmlFor="sess">Session shading</Label>
          <Switch id="sess" checked={s.sessions} onCheckedChange={(v) => set({ sessions: v })} />

          <Label>SMT swing strength</Label>
          <Select value={String(s.smtStrength)} onValueChange={(v) => set({ smtStrength: Number(v) })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[2, 3, 5, 8].map((n) => <SelectItem key={n} value={String(n)}>{n} bars each side</SelectItem>)}
            </SelectContent>
          </Select>

          <Label>FVG minimum size</Label>
          <Select value={String(s.indicators.fvgMinAtr)} onValueChange={(v) => set({ indicators: { ...s.indicators, fvgMinAtr: Number(v) } })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[0, 0.25, 0.5, 0.75, 1].map((n) => <SelectItem key={n} value={String(n)}>{n === 0 ? "Show all gaps" : `${n} × ATR(14)`}</SelectItem>)}
            </SelectContent>
          </Select>

          <Label>Replay step from</Label>
          <Select value={s.maxBase} onValueChange={(v) => set({ maxBase: v as Tf })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(["M1", "M3", "M5", "M15"] as Tf[]).map((t) => <SelectItem key={t} value={t}>{t} when available</SelectItem>)}
            </SelectContent>
          </Select>

          <Label htmlFor="bal">Start balance ($)</Label>
          <Input id="bal" className="num h-9" type="number" min={100} value={s.balance} onChange={(e) => set({ balance: Number(e.target.value) || 10000 })} />

          <Label htmlFor="risk">Default risk (%)</Label>
          <Input id="risk" className="num h-9" type="number" step={0.25} min={0.1} value={s.riskPct} onChange={(e) => set({ riskPct: Number(e.target.value) || 1 })} />

          <Label>Spread</Label>
          <Select value={s.spreadMode} onValueChange={(v) => set({ spreadMode: v as Settings["spreadMode"] })}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="bar">From each MT5 bar</SelectItem>
              <SelectItem value="fixed">Fixed per symbol</SelectItem>
            </SelectContent>
          </Select>
          {s.spreadMode === "fixed" && Object.keys(p.cfg.symbols).map((sym) => (
            <div key={sym} className="contents">
              <Label className="pl-3 text-muted-foreground">{sym} (points)</Label>
              <Input className="num h-9" type="number" min={0} value={s.fixedSpread[sym] ?? 0} onChange={(e) => set({ fixedSpread: { ...s.fixedSpread, [sym]: Number(e.target.value) } })} />
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Charts by{" "}
          <a className="text-primary hover:underline" href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a>
          . UI by Dens-UI. Orders are simulated; nothing is sent to MT5.
        </p>
      </DialogContent>
    </Dialog>
  )
}
