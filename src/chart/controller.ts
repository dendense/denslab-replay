// Owns one Lightweight Charts instance: candles, volume, the drawing primitive and pointer handling.
import {
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  createChart,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
  type LogicalRange,
} from "lightweight-charts"
import type { Bar } from "@/lib/api"
import { fmtTime, DAY_NAMES } from "@/lib/time"
import { TimeIndex, type Pt, type XY } from "./geometry"
import {
  DrawingPrimitive,
  POINTS_NEEDED,
  hitTest,
  moveHandle,
  newId,
  positionPoints,
  type Drawing,
  type Hit,
  type OrderLine,
  type Overlay,
  type SessionBox,
  measureSessions,
  type ToolId,
  type Zone,
} from "./drawings"
import type { MacdOut, Point } from "@/lib/indicators"
import { CountdownPrimitive, candleRemaining, fmtCountdown } from "./countdown"

export interface CandleTheme {
  up: string
  down: string
  upWick: string
  downWick: string
  upBorder: string
  downBorder: string
}

export const CANDLE_THEMES: Record<string, CandleTheme> = {
  openmarket: { up: "#e8e6e3", down: "#ff8a00", upWick: "#e8e6e3", downWick: "#ff8a00", upBorder: "#e8e6e3", downBorder: "#ff8a00" },
  classic: { up: "#24ab7e", down: "#e24942", upWick: "#24ab7e", downWick: "#e24942", upBorder: "#24ab7e", downBorder: "#e24942" },
  hollow: { up: "rgba(0,0,0,0)", down: "#e24942", upWick: "#24ab7e", downWick: "#e24942", upBorder: "#24ab7e", downBorder: "#e24942" },
}

export const DRAW_COLORS = ["#19a3a4", "#ff9a1f", "#ecf2f0", "#24ab7e", "#e24942", "#456ed1", "#ca449a", "#a5931b"]

export interface ControllerEvents {
  onCrosshair?: (bar: Bar | null, time: number | null) => void
  onNeedOlder?: () => void
  onDrawingsChange?: (d: Drawing[], commit: boolean) => void
  onSelect?: (d: Drawing | null) => void
  onToolDone?: () => void
  onOrderDrag?: (id: string, line: OrderLine["kind"], price: number, done: boolean) => void
  /** A click on the long/short button of the last-price line. */
  onQuickTrade?: (side: "buy" | "sell") => void
  onPickTime?: (time: number) => void
  onRangeChange?: (r: { from: number; to: number } | null) => void
}

export class ChartController {
  chart: IChartApi
  candles: ISeriesApi<"Candlestick">
  volume: ISeriesApi<"Histogram">
  index = new TimeIndex()
  prim: DrawingPrimitive
  bars: Bar[] = []
  stepSec = 60
  tzMin = 0
  tool: ToolId = "cursor"
  magnet = false
  locked = false
  pickMode = false
  private el: HTMLElement
  private ev: ControllerEvents
  private drag: { hit: Hit; start: Pt; orig: Drawing | null; moved: boolean } | null = null
  private draftClicks = 0
  private ro: ResizeObserver
  private syncing = false
  private countdown = new CountdownPrimitive()
  private theme: CandleTheme = CANDLE_THEMES.openmarket
  private emas = new Map<number, ISeriesApi<"Line">>()
  private osc: { macd?: { line: ISeriesApi<"Line">; signal: ISeriesApi<"Line">; hist: ISeriesApi<"Histogram"> }; rsi?: ISeriesApi<"Line"> } = {}

  constructor(el: HTMLElement, digits: number, ev: ControllerEvents) {
    this.el = el
    this.ev = ev
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { color: "#121514" },
        textColor: "#9aa8a5",
        fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: "rgba(38,44,43,0.55)" }, horzLines: { color: "rgba(38,44,43,0.55)" } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#797979", width: 1, style: LineStyle.Dashed, labelBackgroundColor: "#262c2b" },
        horzLine: { color: "#797979", width: 1, style: LineStyle.Dashed, labelBackgroundColor: "#262c2b" },
      },
      rightPriceScale: { borderColor: "#262c2b", scaleMargins: { top: 0.08, bottom: 0.12 } },
      timeScale: { borderColor: "#262c2b", rightOffset: 12, barSpacing: 7, timeVisible: true, secondsVisible: false },
      localization: {
        timeFormatter: (t: Time) => {
          const s = (t as number) + this.tzMin * 60
          return `${DAY_NAMES[new Date(s * 1000).getUTCDay()]} ${fmtTime(t as number, this.tzMin)}`
        },
        priceFormatter: (p: number) => p.toFixed(this.prim?.digits ?? digits),
      },
    })
    this.candles = this.chart.addSeries(CandlestickSeries, { priceLineVisible: true, lastValueVisible: true })
    this.volume = this.chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false })
    this.chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.86, bottom: 0 }, visible: false })
    this.setCandleTheme(CANDLE_THEMES.openmarket)
    this.prim = new DrawingPrimitive(this.index, digits)
    this.candles.attachPrimitive(this.prim)
    this.candles.attachPrimitive(this.countdown)

    this.chart.subscribeCrosshairMove(this.onCrosshair)
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange)
    el.addEventListener("pointerdown", this.onDown, true)
    el.addEventListener("pointermove", this.onMove, true)
    window.addEventListener("pointerup", this.onUp, true)
    el.addEventListener("dblclick", this.onDbl, true)
    this.ro = new ResizeObserver(() => this.prim.update({}))
    this.ro.observe(el)
  }

  destroy() {
    this.el.removeEventListener("pointerdown", this.onDown, true)
    this.el.removeEventListener("pointermove", this.onMove, true)
    window.removeEventListener("pointerup", this.onUp, true)
    this.el.removeEventListener("dblclick", this.onDbl, true)
    this.ro.disconnect()
    this.chart.remove()
  }

  setCandleTheme(t: CandleTheme) {
    this.theme = t
    this.candles.applyOptions({ upColor: t.up, downColor: t.down, wickUpColor: t.upWick, wickDownColor: t.downWick, borderUpColor: t.upBorder, borderDownColor: t.downBorder, borderVisible: true })
    if (this.bars.length) this.volume.setData(this.bars.map((b) => this.volBar(b)))
  }

  setDigits(d: number) {
    this.prim.setDigits(d)
    this.candles.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } })
  }

  setTz(min: number) {
    this.tzMin = min
    this.chart.applyOptions({
      timeScale: {
        tickMarkFormatter: (t: Time, type: number) => {
          const d = new Date(((t as number) + min * 60) * 1000)
          if (type === 0) return String(d.getUTCFullYear())
          if (type === 1) return d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })
          if (type === 2) return String(d.getUTCDate())
          return fmtTime(t as number, min, false)
        },
      },
    })
  }

  private volBar(b: Bar) {
    const up = b.close >= b.open
    return { time: b.time as UTCTimestamp, value: b.volume, color: up ? "rgba(154,168,165,0.18)" : "rgba(255,138,0,0.22)" }
  }

  /** Replace all data. keepView keeps the visible time range when possible. */
  setBars(bars: Bar[], stepSec: number, keepView = false) {
    const range = keepView ? this.visibleTimeRange() : null
    // Copy: the feed keeps pushing into its own array, and upsertBars must see those bars as new
    // so the time index grows with them.
    this.bars = bars.slice()
    this.stepSec = stepSec
    this.index.set(bars.map((b) => b.time), stepSec)
    this.candles.setData(bars.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })))
    this.volume.setData(bars.map((b) => this.volBar(b)))
    if (range) this.setVisibleTimeRange(range)
    this.measureSessions()
  }

  /** Add older bars to the left without moving the view. */
  prependBars(older: Bar[]) {
    if (!older.length) return
    const lr = this.chart.timeScale().getVisibleLogicalRange()
    const firstKnown = this.bars[0]?.time ?? Infinity
    const add = older.filter((b) => b.time < firstKnown)
    this.setBars([...add, ...this.bars], this.stepSec)
    if (lr) this.chart.timeScale().setVisibleLogicalRange({ from: lr.from + add.length, to: lr.to + add.length })
  }

  /** Update or append the last bar(s). */
  upsertBars(bs: Bar[]) {
    for (const b of bs) {
      const last = this.bars[this.bars.length - 1]
      if (last && b.time < last.time) continue
      if (last && b.time === last.time) this.bars[this.bars.length - 1] = b
      else {
        this.bars.push(b)
        this.index.set(this.bars.map((x) => x.time), this.stepSec)
      }
      this.candles.update({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })
      this.volume.update(this.volBar(b))
    }
    if (bs.length && this.sessionDefs.length) this.measureSessions()
  }

  visibleTimeRange() {
    const r = this.chart.timeScale().getVisibleLogicalRange()
    if (!r || !this.bars.length) return null
    return { from: this.index.toTime(r.from), to: this.index.toTime(r.to) }
  }

  setVisibleTimeRange(r: { from: number; to: number }) {
    if (!this.bars.length) return
    this.syncing = true
    this.chart.timeScale().setVisibleLogicalRange({ from: this.index.toLogical(r.from), to: this.index.toLogical(r.to) })
    this.syncing = false
  }

  scrollToTime(t: number, barsRight = 20) {
    const l = this.index.toLogical(t)
    const r = this.chart.timeScale().getVisibleLogicalRange()
    const width = r ? r.to - r.from : 150
    this.chart.timeScale().setVisibleLogicalRange({ from: l - width + barsRight, to: l + barsRight })
  }

  fit() {
    const n = this.bars.length
    this.chart.timeScale().setVisibleLogicalRange({ from: n - 150, to: n + 12 })
  }

  setCrosshairTime(t: number | null) {
    if (t == null || !this.bars.length) return this.chart.clearCrosshairPosition()
    const i = Math.round(this.index.toLogical(t))
    const b = this.bars[Math.max(0, Math.min(this.bars.length - 1, i))]
    if (b) this.chart.setCrosshairPosition(b.close, b.time as UTCTimestamp, this.candles)
  }

  // ---------- drawing state ----------

  setDrawings(d: Drawing[]) {
    this.prim.update({ drawings: d })
  }
  get drawings() {
    return this.prim.state.drawings
  }
  setOrders(o: OrderLine[]) {
    this.prim.update({ orders: o })
  }
  setOverlays(o: Overlay[]) {
    this.prim.update({ overlays: o })
  }
  /** Session windows to frame; each box is sized to the bars inside it and follows them as they change. */
  setSessions(s: SessionBox[]) {
    this.sessionDefs = s
    this.measureSessions()
  }
  private sessionDefs: SessionBox[] = []
  private measureSessions() {
    this.prim.update({ sessions: measureSessions(this.sessionDefs, this.bars, this.stepSec) })
  }
  /** Refresh the candle close countdown; `now` is the wall clock live, the cursor in replay. */
  updateCountdown(now: number) {
    const last = this.bars[this.bars.length - 1]
    const left = candleRemaining(last?.time, this.stepSec, now)
    if (!last || left == null) return this.countdown.set(0, "", "", "")
    const bg = last.close >= last.open ? this.theme.upBorder : this.theme.downBorder
    this.countdown.set(last.close, fmtCountdown(left), bg, isLight(bg) ? "#0c0b0b" : "#ffffff")
  }

  setZones(z: Zone[]) {
    this.prim.update({ zones: z })
  }

  // ---------- indicators ----------

  /** Show (points) or remove (null) an EMA line on the price pane. */
  setEma(period: number, color: string, points: Point[] | null) {
    let s = this.emas.get(period)
    if (!points) {
      if (s) { this.chart.removeSeries(s); this.emas.delete(period) }
      return
    }
    if (!s) {
      s = this.chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: `EMA ${period}` })
      this.emas.set(period, s)
    }
    s.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })))
  }

  /** Create or remove the MACD and RSI panes. Call when the toggles change. */
  configureOscillators(want: { macd: boolean; rsi: boolean }) {
    const has = { macd: !!this.osc.macd, rsi: !!this.osc.rsi }
    if (has.macd === want.macd && has.rsi === want.rsi) return
    if (this.osc.macd) for (const s of Object.values(this.osc.macd)) this.chart.removeSeries(s)
    if (this.osc.rsi) this.chart.removeSeries(this.osc.rsi)
    this.osc = {}
    // Panes left empty are dropped from the end so the price pane gets the space back.
    for (let i = this.chart.panes().length - 1; i > 0; i--) if (!this.chart.panes()[i].getSeries().length) this.chart.removePane(i)
    let pane = 1
    if (want.macd) {
      const hist = this.chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, title: "MACD 12 26 9" }, pane)
      const line = this.chart.addSeries(LineSeries, { color: "#19a3a4", lineWidth: 1, priceLineVisible: false, crosshairMarkerVisible: false }, pane)
      const signal = this.chart.addSeries(LineSeries, { color: "#ff9a1f", lineWidth: 1, priceLineVisible: false, crosshairMarkerVisible: false }, pane)
      this.osc.macd = { hist, line, signal }
      pane++
    }
    if (want.rsi) {
      const r = this.chart.addSeries(LineSeries, { color: "#ca449a", lineWidth: 1, priceLineVisible: false, crosshairMarkerVisible: false, title: "RSI 14", autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) }, pane)
      for (const [price, title] of [[70, "70"], [30, "30"]] as const) r.createPriceLine({ price, color: "rgba(154,168,165,0.5)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title })
      this.osc.rsi = r
    }
    for (let i = 1; i < this.chart.panes().length; i++) this.chart.panes()[i].setHeight(90)
  }

  setOscillators(m: MacdOut | null, r: Point[] | null) {
    const t = (p: Point) => ({ time: p.time as UTCTimestamp, value: p.value })
    if (this.osc.macd && m) {
      this.osc.macd.line.setData(m.macd.map(t))
      this.osc.macd.signal.setData(m.signal.map(t))
      this.osc.macd.hist.setData(m.hist.map((p, i) => ({ ...t(p), color: p.value >= 0 ? (p.value >= (m.hist[i - 1]?.value ?? 0) ? "rgba(36,171,126,0.75)" : "rgba(36,171,126,0.4)") : (p.value <= (m.hist[i - 1]?.value ?? 0) ? "rgba(226,73,66,0.75)" : "rgba(226,73,66,0.4)") })))
    }
    if (this.osc.rsi && r) this.osc.rsi.setData(r.map(t))
  }

  setHidden(h: boolean) {
    this.prim.update({ hidden: h, selected: null })
  }
  /** Show the long/short buttons on the last-price line (replay trading). */
  setQuick(on: boolean) {
    const q = on && this.bars.length ? this.bars[this.bars.length - 1].close : null
    if (q !== this.prim.state.quick) this.prim.update({ quick: q })
  }

  setCursorTime(t: number | null) {
    this.prim.update({ cursorTime: t })
  }
  setTool(t: ToolId) {
    this.tool = t
    this.prim.update({ draft: null })
    this.draftClicks = 0
    this.el.style.cursor = t === "cursor" ? "" : "crosshair"
  }
  select(id: string | null) {
    this.prim.update({ selected: id })
    this.ev.onSelect?.(this.drawings.find((d) => d.id === id) ?? null)
  }
  updateDrawing(id: string, patch: Partial<Drawing>) {
    const next = this.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d))
    this.setDrawings(next)
    this.ev.onDrawingsChange?.(next, true)
    if (this.prim.state.selected === id) this.ev.onSelect?.(next.find((d) => d.id === id) ?? null)
  }
  addDrawing(d: Drawing) {
    const next = [...this.drawings, d]
    this.setDrawings(next)
    this.select(d.id)
    this.ev.onDrawingsChange?.(next, true)
  }
  removeDrawing(id: string) {
    const next = this.drawings.filter((d) => d.id !== id)
    this.setDrawings(next)
    this.select(null)
    this.ev.onDrawingsChange?.(next, true)
  }

  // ---------- pointer handling ----------

  private local(e: PointerEvent | MouseEvent): XY | null {
    const r = this.el.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const w = this.chart.timeScale().width()
    const h = this.pricePaneHeight()
    if (x < 0 || y < 0 || x > w || y > h) return null
    return { x, y }
  }

  private toPt(p: XY): Pt | null {
    const c = this.prim.ctx
    if (!c) return null
    const l = this.chart.timeScale().coordinateToLogical(p.x)
    let price: number | null = this.candles.coordinateToPrice(p.y)
    if (l == null || price == null) return null
    const idx = Math.round(l)
    let time = this.index.toTime(idx)
    if (this.magnet && idx >= 0 && idx < this.bars.length) {
      const b = this.bars[idx]
      const cands = [b.open, b.high, b.low, b.close]
      price = cands.reduce((best, v) => (Math.abs(v - price!) < Math.abs(best - price!) ? v : best), cands[0])
      time = b.time
    }
    return { time, price }
  }

  private paneSize() {
    return { W: this.chart.timeScale().width(), H: this.pricePaneHeight() }
  }

  private pricePaneHeight() {
    return this.chart.panes()[0]?.getHeight() ?? this.el.getBoundingClientRect().height - this.chart.timeScale().height()
  }

  private blockChart(block: boolean) {
    this.chart.applyOptions({ handleScroll: !block, handleScale: !block })
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const p = this.local(e)
    if (!p) return
    const pt = this.toPt(p)
    if (!pt) return

    if (this.pickMode) {
      e.stopPropagation()
      this.pickMode = false
      this.el.style.cursor = ""
      this.ev.onPickTime?.(this.index.snap(pt.time))
      return
    }

    if (this.prim.state.quick != null && this.prim.ctx) {
      const { W, H } = this.paneSize()
      const hit = hitTest(this.prim.ctx, this.prim.state, p, W, H)
      if (hit?.kind === "quick") {
        e.stopPropagation()
        e.preventDefault()
        this.ev.onQuickTrade?.(hit.side)
        return
      }
    }

    if (this.tool !== "cursor") {
      e.stopPropagation()
      e.preventDefault()
      this.blockChart(true)
      const need = POINTS_NEEDED[this.tool]
      const st = this.prim.state
      if (this.tool === "long" || this.tool === "short") {
        const d: Drawing = { id: newId(), type: this.tool, pts: positionPoints(this.tool, pt, this.stepSec), color: "#ecf2f0", width: 1 }
        return this.finishDraft(d)
      }
      if (!st.draft) {
        const d: Drawing = { id: newId(), type: this.tool as Drawing["type"], pts: need === 1 ? [pt] : [pt, pt], color: this.defaultColor(), width: this.tool === "measure" ? 1 : 1.5 }
        if (need === 1) {
          if (d.type === "text") d.text = window.prompt("Text", "") || "Note"
          return this.finishDraft(d)
        }
        this.draftClicks = 1
        this.prim.update({ draft: d })
      } else {
        this.draftClicks++
        const d = { ...st.draft, pts: [st.draft.pts[0], pt] }
        if (this.draftClicks >= need) this.finishDraft(d)
        else this.prim.update({ draft: d })
      }
      return
    }

    if (this.locked) return
    const { W, H } = this.paneSize()
    const c = this.prim.ctx
    if (!c) return
    const hit = hitTest(c, this.prim.state, p, W, H)
    if (!hit) {
      if (this.prim.state.selected) this.select(null)
      return
    }
    e.stopPropagation()
    e.preventDefault()
    this.blockChart(true)
    if (hit.kind === "quick") return
    if (hit.kind !== "order") this.select(hit.id)
    const orig = hit.kind === "order" ? null : this.drawings.find((d) => d.id === hit.id) ?? null
    this.drag = { hit, start: pt, orig, moved: false }
  }

  private defaultColor() {
    if (this.tool === "fib") return "#9aa8a5"
    if (this.tool === "rect") return "#456ed1"
    if (this.tool === "text") return "#ecf2f0"
    return "#19a3a4"
  }

  private finishDraft(d: Drawing) {
    this.draftClicks = 0
    this.blockChart(false)
    if (d.type === "measure") {
      // Measure is a one-off: shown until the next click.
      this.prim.update({ draft: d })
      this.ev.onToolDone?.()
      this.tool = "cursor"
      this.el.style.cursor = ""
      setTimeout(() => this.el.addEventListener("pointerdown", () => this.prim.update({ draft: null }), { once: true }), 0)
      return
    }
    const next = [...this.drawings, d]
    this.prim.update({ draft: null, drawings: next, selected: d.id })
    this.ev.onDrawingsChange?.(next, true)
    this.ev.onSelect?.(d)
    this.ev.onToolDone?.()
    this.tool = "cursor"
    this.el.style.cursor = ""
  }

  private onMove = (e: PointerEvent) => {
    const p = this.local(e)
    const st = this.prim.state
    if (st.draft && this.draftClicks > 0 && p) {
      const pt = this.toPt(p)
      if (pt) this.prim.update({ draft: { ...st.draft, pts: [st.draft.pts[0], pt] } })
      return
    }
    if (this.drag) {
      if (!p) return
      const pt = this.toPt(p)
      if (!pt) return
      this.drag.moved = true
      const h = this.drag.hit
      if (h.kind === "order") {
        this.ev.onOrderDrag?.(h.id, h.line, pt.price, false)
        return
      }
      const o = this.drag.orig!
      let pts: Pt[]
      if (h.kind === "handle") pts = moveHandle(o, h.index, pt)
      else {
        const dl = this.index.toLogical(pt.time) - this.index.toLogical(this.drag.start.time)
        const dp = pt.price - this.drag.start.price
        pts = o.pts.map((q) => ({ time: this.index.toTime(this.index.toLogical(q.time) + dl), price: q.price + dp }))
      }
      const next = this.drawings.map((d) => (d.id === o.id ? { ...d, pts } : d))
      this.prim.update({ drawings: next })
      this.ev.onDrawingsChange?.(next, false)
      return
    }
    if (this.tool === "cursor" && p && !this.locked) {
      const c = this.prim.ctx
      if (!c) return
      const { W, H } = this.paneSize()
      const hit = hitTest(c, st, p, W, H)
      const hover = hit && hit.kind !== "order" ? hit.id : null
      if (hover !== st.hover) this.prim.update({ hover })
      this.el.style.cursor = hit ? (hit.kind === "order" ? "ns-resize" : hit.kind === "handle" ? "grab" : "pointer") : this.pickMode ? "crosshair" : ""
    }
  }

  private onUp = (e: PointerEvent) => {
    if (!this.drag) return
    const d = this.drag
    this.drag = null
    this.blockChart(false)
    if (d.hit.kind === "order") {
      const p = this.local(e)
      const pt = p ? this.toPt(p) : null
      if (pt && d.moved) this.ev.onOrderDrag?.(d.hit.id, d.hit.line, pt.price, true)
      return
    }
    if (d.moved) this.ev.onDrawingsChange?.(this.drawings, true)
  }

  private onDbl = (e: MouseEvent) => {
    const p = this.local(e)
    const c = this.prim.ctx
    if (!p || !c) return
    const { W, H } = this.paneSize()
    const hit = hitTest(c, this.prim.state, p, W, H)
    if (hit?.kind === "body") {
      const d = this.drawings.find((x) => x.id === hit.id)
      if (d?.type === "text") {
        e.stopPropagation()
        const t = window.prompt("Text", d.text || "")
        if (t != null) this.updateDrawing(d.id, { text: t })
      }
    }
  }

  cancelDraft() {
    this.prim.update({ draft: null })
    this.draftClicks = 0
    this.blockChart(false)
  }

  // ---------- crosshair / range ----------

  private onCrosshair = (p: MouseEventParams<Time>) => {
    if (!p.time || !p.point) return this.ev.onCrosshair?.(null, null)
    const t = p.time as number
    const i = Math.round(this.index.toLogical(t))
    this.ev.onCrosshair?.(this.bars[i] ?? null, t)
  }

  private onRange = (r: LogicalRange | null) => {
    this.prim.update({})
    if (r && r.from < 30) this.ev.onNeedOlder?.()
    if (!this.syncing && r && this.bars.length) this.ev.onRangeChange?.({ from: this.index.toTime(r.from), to: this.index.toTime(r.to) })
  }
}

function isLight(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return false
  const n = parseInt(m[1], 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150
}
