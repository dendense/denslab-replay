import { useEffect, useRef, useState } from "react"
import { Trash2, Copy, Crosshair } from "lucide-react"
import { api, type Bar, type SymbolInfo, type Tf } from "@/lib/api"
import { fmtPrice } from "@/lib/time"
import { ChartController, CANDLE_THEMES, DRAW_COLORS, type ControllerEvents } from "@/chart/controller"
import { newId, type Drawing, type ToolId } from "@/chart/drawings"
import { cn } from "@/lib/utils"

export interface PaneApi {
  ctrl: ChartController
  undo: () => void
  redo: () => void
  clearDrawings: () => void
}

interface Props {
  symbol: string
  info: SymbolInfo
  tf: Tf
  tool: ToolId
  magnet: boolean
  locked: boolean
  hidden: boolean
  candles: keyof typeof CANDLE_THEMES
  tzMin: number
  badge?: React.ReactNode
  compact?: boolean
  active?: boolean
  events?: ControllerEvents
  onReady: (api: PaneApi | null) => void
  onToolDone: () => void
  onFocus?: () => void
  onUseDrawing?: (d: Drawing) => void
}

export function ChartPane(p: Props) {
  const el = useRef<HTMLDivElement>(null)
  const ctrlRef = useRef<ChartController | null>(null)
  const [hover, setHover] = useState<Bar | null>(null)
  const [last, setLast] = useState<Bar | null>(null)
  const [selected, setSelected] = useState<Drawing | null>(null)
  const hist = useRef<{ stack: Drawing[][]; pos: number }>({ stack: [[]], pos: 0 })
  const saveTimer = useRef<number>(0)
  const props = useRef(p)
  props.current = p

  // create the chart once per symbol
  useEffect(() => {
    if (!el.current) return
    const symbol = p.symbol
    const save = (d: Drawing[]) => {
      clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => api.kvSet(`drawings:${symbol}`, d).catch(() => {}), 400)
    }
    const record = (d: Drawing[]) => {
      const h = hist.current
      h.stack = [...h.stack.slice(0, h.pos + 1), d].slice(-100)
      h.pos = h.stack.length - 1
    }
    const ctrl = new ChartController(el.current, p.info.digits, {
      ...props.current.events,
      onCrosshair: (b, t) => { setHover(b); props.current.events?.onCrosshair?.(b, t) },
      onDrawingsChange: (d, commit) => { if (commit) { record(d); save(d) } },
      onSelect: (d) => setSelected(d),
      onToolDone: () => props.current.onToolDone(),
      onNeedOlder: () => props.current.events?.onNeedOlder?.(),
      onOrderDrag: (...a) => props.current.events?.onOrderDrag?.(...a),
      onQuickTrade: (side) => props.current.events?.onQuickTrade?.(side),
      onPickTime: (t) => props.current.events?.onPickTime?.(t),
      onRangeChange: (r) => props.current.events?.onRangeChange?.(r),
    })
    ctrl.setDigits(p.info.digits)
    ctrlRef.current = ctrl
    const apply = (d: Drawing[]) => { ctrl.setDrawings(d); ctrl.select(null); save(d) }
    const paneApi: PaneApi = {
      ctrl,
      undo: () => { const h = hist.current; if (h.pos > 0) apply(h.stack[--h.pos]) },
      redo: () => { const h = hist.current; if (h.pos < h.stack.length - 1) apply(h.stack[++h.pos]) },
      clearDrawings: () => { record([]); apply([]) },
    }
    api.kvGet<Drawing[]>(`drawings:${symbol}`).then((d) => {
      if (ctrlRef.current !== ctrl) return
      const list = d ?? []
      ctrl.setDrawings(list)
      hist.current = { stack: [list], pos: 0 }
    }).catch(() => {})
    props.current.onReady(paneApi)
    return () => {
      props.current.onReady(null)
      ctrlRef.current = null
      ctrl.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.symbol])

  useEffect(() => { ctrlRef.current?.setTool(p.tool) }, [p.tool])
  useEffect(() => { if (ctrlRef.current) ctrlRef.current.magnet = p.magnet }, [p.magnet])
  useEffect(() => { if (ctrlRef.current) ctrlRef.current.locked = p.locked }, [p.locked])
  useEffect(() => { ctrlRef.current?.setHidden(p.hidden) }, [p.hidden])
  useEffect(() => { ctrlRef.current?.setCandleTheme(CANDLE_THEMES[p.candles]) }, [p.candles])
  useEffect(() => { ctrlRef.current?.setTz(p.tzMin) }, [p.tzMin])

  // keep "last bar" for the legend fresh without re-rendering on every tick
  useEffect(() => {
    const id = window.setInterval(() => {
      const b = ctrlRef.current?.bars.at(-1) ?? null
      setLast((prev) => (prev?.time === b?.time && prev?.close === b?.close ? prev : b))
    }, 250)
    return () => clearInterval(id)
  }, [])

  // Delete / Escape for the selected drawing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!p.active) return
      const t = e.target as HTMLElement
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return
      const ctrl = ctrlRef.current
      if (!ctrl) return
      if ((e.key === "Delete" || e.key === "Backspace") && ctrl.prim.state.selected) {
        ctrl.removeDrawing(ctrl.prim.state.selected)
        e.preventDefault()
      }
      if (e.key === "Escape") { ctrl.cancelDraft(); ctrl.select(null) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [p.active])

  const [empty, setEmpty] = useState(false)
  useEffect(() => {
    const id = window.setInterval(() => setEmpty(!!ctrlRef.current && ctrlRef.current.bars.length === 0), 1000)
    return () => clearInterval(id)
  }, [])
  const b = hover ?? last
  const prev = b && ctrlRef.current ? ctrlRef.current.bars[ctrlRef.current.bars.indexOf(b) - 1] : null
  const chg = b && prev ? ((b.close - prev.close) / prev.close) * 100 : null
  const up = b ? b.close >= b.open : true
  const f = (v: number) => fmtPrice(v, p.info.digits)

  return (
    <div className={cn("relative h-full min-h-0 w-full", p.active && !p.compact && "")} onPointerDown={p.onFocus}>
      <div ref={el} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-3 top-2 z-10 flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-bold tracking-tight text-foreground">{p.symbol}</span>
          <span className="text-[12px] text-muted-foreground">{p.info.label}</span>
          <span className="num rounded bg-secondary px-1.5 text-[11px] text-muted-foreground">{p.tf}</span>
          {p.badge}
        </div>
        {b && (
          <div className="num flex flex-wrap gap-x-2.5 text-[11px] text-muted-foreground">
            <span>O <b className={up ? "text-foreground" : "text-highlight"}>{f(b.open)}</b></span>
            <span>H <b className={up ? "text-foreground" : "text-highlight"}>{f(b.high)}</b></span>
            <span>L <b className={up ? "text-foreground" : "text-highlight"}>{f(b.low)}</b></span>
            <span>C <b className={up ? "text-foreground" : "text-highlight"}>{f(b.close)}</b></span>
            {chg != null && <span className={chg >= 0 ? "text-foreground" : "text-highlight"}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}
            {!p.compact && b.volume > 0 && <span>Vol <b className="text-foreground">{Math.round(b.volume).toLocaleString()}</b></span>}
            {!p.compact && b.spread > 0 && <span>Spr <b className="text-foreground">{b.spread}</b></span>}
          </div>
        )}
      </div>
      {empty && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-[13px] text-muted-foreground">
          No {p.symbol} {p.tf} bars yet. Sync them from MT5 in Data.
        </div>
      )}
      {selected && !p.locked && (
        <SelectedToolbar
          d={selected}
          onColor={(color) => ctrlRef.current?.updateDrawing(selected.id, { color })}
          onWidth={(width) => ctrlRef.current?.updateDrawing(selected.id, { width })}
          onDelete={() => ctrlRef.current?.removeDrawing(selected.id)}
          onClone={() => {
            const c = ctrlRef.current
            if (!c) return
            const copy = { ...selected, id: newId(), pts: selected.pts.map((q) => ({ time: q.time + c.stepSec * 5, price: q.price })) }
            c.addDrawing(copy)
          }}
          onUse={p.onUseDrawing && (selected.type === "long" || selected.type === "short") ? () => p.onUseDrawing!(selected) : undefined}
        />
      )}
    </div>
  )
}

function SelectedToolbar(p: { d: Drawing; onColor: (c: string) => void; onWidth: (w: number) => void; onDelete: () => void; onClone: () => void; onUse?: () => void }) {
  return (
    <div className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-border bg-popover/95 p-1 shadow-raised backdrop-blur">
      {p.d.type !== "long" && p.d.type !== "short" && DRAW_COLORS.map((c) => (
        <button key={c} aria-label={`Color ${c}`} onClick={() => p.onColor(c)} className={cn("size-5 rounded-full ring-offset-2 ring-offset-popover", p.d.color === c && "ring-2 ring-ring")} style={{ background: c }} />
      ))}
      {p.d.type !== "text" && p.d.type !== "long" && p.d.type !== "short" && (
        <div className="ml-1 flex items-center gap-0.5 border-l border-border pl-1">
          {[1, 1.5, 2.5].map((w) => (
            <button key={w} onClick={() => p.onWidth(w)} className={cn("flex h-6 w-7 items-center justify-center rounded-md hover:bg-secondary", p.d.width === w && "bg-secondary")} aria-label={`Width ${w}`}>
              <span className="block w-4 rounded bg-foreground" style={{ height: w }} />
            </button>
          ))}
        </div>
      )}
      <div className="ml-1 flex items-center gap-0.5 border-l border-border pl-1">
        {p.onUse && (
          <button onClick={p.onUse} className="flex h-6 items-center gap-1 rounded-md bg-soft px-2 text-[12px] font-semibold text-soft-foreground hover:bg-soft/80">
            <Crosshair className="size-3.5" /> Place order
          </button>
        )}
        <button onClick={p.onClone} className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Clone">
          <Copy className="size-3.5" />
        </button>
        <button onClick={p.onDelete} className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-destructive" aria-label="Delete">
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
