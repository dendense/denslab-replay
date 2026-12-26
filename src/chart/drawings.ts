// Drawing tools rendered as one Lightweight Charts series primitive.
// Points are stored as (time, price), so a drawing made on M5 sits at the same place on H1.
import type {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts"
import type { CanvasRenderingTarget2D } from "fancy-canvas"
import { distToSegment, extendLine, TimeIndex, type Pt, type XY } from "./geometry"

export type ToolId =
  | "cursor"
  | "trend"
  | "ray"
  | "extended"
  | "hline"
  | "hray"
  | "vline"
  | "rect"
  | "fib"
  | "long"
  | "short"
  | "text"
  | "measure"

export const POINTS_NEEDED: Record<ToolId, number> = {
  cursor: 0, trend: 2, ray: 2, extended: 2, hline: 1, hray: 1, vline: 1, rect: 2, fib: 2, long: 1, short: 1, text: 1, measure: 2,
}

export interface Drawing {
  id: string
  type: Exclude<ToolId, "cursor">
  pts: Pt[]
  color: string
  width: number
  text?: string
  fill?: boolean
}

export interface OrderLine {
  id: string
  kind: "entry" | "sl" | "tp"
  price: number
  color: string
  label: string
  draggable: boolean
  dashed?: boolean
}

export interface Overlay {
  a: Pt
  b: Pt
  color: string
  label?: string
  dashed?: boolean
  /** Put the label at the newer end, above (swing highs) or below (swing lows). */
  side?: "above" | "below"
}

export interface Zone {
  from: number // time the zone starts (drawn to the right edge)
  top: number
  bottom: number
  color: string
  label: string
}

export interface SessionBox {
  from: number
  to: number
  /** Fill colour of the box. */
  color: string
  /** Border and label colour. */
  stroke: string
  label: string
}

/** A session box sized to the bars inside it: high to low, and as far right as the bars reach. */
export interface MeasuredSession extends SessionBox {
  high: number
  low: number
  /** Right edge: the session end, or the end of the last bar while the session is still forming. */
  end: number
}

/** Size each session to the high and low of the bars inside [from, to). Sessions with no bars are left out. */
export function measureSessions(defs: SessionBox[], bars: { time: number; high: number; low: number }[], stepSec: number): MeasuredSession[] {
  const out: MeasuredSession[] = []
  for (const d of defs) {
    let lo = 0
    let hi = bars.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (bars[mid].time < d.from) lo = mid + 1
      else hi = mid
    }
    let high = -Infinity
    let low = Infinity
    let last = -1
    for (let i = lo; i < bars.length && bars[i].time < d.to; i++) {
      if (bars[i].high > high) high = bars[i].high
      if (bars[i].low < low) low = bars[i].low
      last = i
    }
    if (last < 0) continue
    out.push({ ...d, high, low, end: Math.min(d.to, bars[last].time + stepSec) })
  }
  return out
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618]
const FIB_COLORS = ["#9aa8a5", "#e24942", "#ff9a1f", "#24ab7e", "#19a3a4", "#456ed1", "#9aa8a5", "#ca449a", "#ca449a"]

export const UP = "#24ab7e"
export const DOWN = "#e24942"
const FONT = "11px 'JetBrains Mono Variable', ui-monospace, monospace"

export interface Ctx {
  chart: IChartApi
  series: ISeriesApi<SeriesType>
  index: TimeIndex
  digits: number
}

export const toXY = (c: Ctx, p: Pt): XY | null => {
  const x = c.chart.timeScale().logicalToCoordinate(c.index.toLogical(p.time) as never)
  const y = c.series.priceToCoordinate(p.price)
  if (x == null || y == null) return null
  return { x, y }
}

export const fromXY = (c: Ctx, xy: XY): Pt | null => {
  const l = c.chart.timeScale().coordinateToLogical(xy.x)
  const price = c.series.coordinateToPrice(xy.y)
  if (l == null || price == null) return null
  return { time: c.index.toTime(l), price }
}

/** Default levels for a fresh long/short tool: 1:2 R:R using 0.4% of price as the stop. */
export function positionPoints(type: "long" | "short", at: Pt, stepSec: number): Pt[] {
  const risk = at.price * 0.004
  const dir = type === "long" ? 1 : -1
  const end = at.time + stepSec * 30
  return [at, { time: end, price: at.price + dir * risk * 2 }, { time: end, price: at.price - dir * risk }]
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg = "#0c0b0b", align: "left" | "right" | "center" = "left") {
  ctx.font = FONT
  const w = ctx.measureText(text).width + 10
  const h = 17
  const x0 = align === "left" ? x : align === "right" ? x - w : x - w / 2
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.roundRect(x0, y - h / 2, w, h, 4)
  ctx.fill()
  ctx.fillStyle = fg
  ctx.textBaseline = "middle"
  ctx.fillText(text, x0 + 5, y + 0.5)
}

const alpha = (hex: string, a: number) => {
  const h = hex.replace("#", "")
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export interface RenderState {
  drawings: Drawing[]
  draft: Drawing | null
  selected: string | null
  hover: string | null
  orders: OrderLine[]
  overlays: Overlay[]
  sessions: MeasuredSession[]
  zones: Zone[]
  hidden: boolean
  cursorTime: number | null // replay cursor: shade the future
  quick: number | null // last price: show the long/short buttons on its line (replay only)
}

/** The quick-trade buttons on the last-price line: long above it, short below, at the right edge. */
export function quickBoxes(y: number, W: number) {
  const s = 18
  const x = W - s - 6
  return { buy: { x, y: y - s - 3, s }, sell: { x, y: y + 3, s } }
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private owner: DrawingPrimitive) {}

  drawBackground(target: CanvasRenderingTarget2D) {
    const c = this.owner.ctx
    if (!c) return
    const s = this.owner.state
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      for (const b of s.sessions) {
        const a = toXY(c, { time: b.from, price: b.high })
        const z = toXY(c, { time: b.end, price: b.low })
        if (!a || !z || z.x < 0 || a.x > mediaSize.width) continue
        const x = Math.round(a.x) + 0.5
        const y = Math.round(a.y) + 0.5
        const w = Math.max(1, Math.round(z.x - a.x))
        const h = Math.max(1, Math.round(z.y - a.y))
        ctx.fillStyle = b.color
        ctx.fillRect(x, y, w, h)
        ctx.strokeStyle = b.stroke
        ctx.lineWidth = 1
        ctx.strokeRect(x, y, w, h)
        ctx.font = FONT
        if (ctx.measureText(b.label).width + 4 > w) continue
        ctx.fillStyle = b.stroke
        ctx.textBaseline = "bottom"
        ctx.fillText(b.label, Math.max(x, 0) + 4, y - 3)
      }
      for (const z of s.zones) {
        const a = toXY(c, { time: z.from, price: z.top })
        const y2 = c.series.priceToCoordinate(z.bottom)
        if (!a || y2 == null || a.x > mediaSize.width) continue
        const x0 = Math.max(a.x, 0)
        ctx.fillStyle = z.color
        ctx.fillRect(x0, Math.min(a.y, y2), mediaSize.width - x0, Math.max(1, Math.abs(y2 - a.y)))
        ctx.font = FONT
        ctx.fillStyle = "rgba(236,242,240,0.55)"
        ctx.textBaseline = "middle"
        ctx.fillText(z.label, x0 + 4, (a.y + y2) / 2)
      }
    })
  }

  draw(target: CanvasRenderingTarget2D) {
    const c = this.owner.ctx
    if (!c) return
    const s = this.owner.state
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const W = mediaSize.width
      const H = mediaSize.height
      for (const o of s.overlays) this.overlay(ctx, c, o)
      if (!s.hidden) {
        for (const d of s.drawings) this.drawing(ctx, c, d, W, H, d.id === s.selected, d.id === s.hover)
      }
      if (s.draft) this.drawing(ctx, c, s.draft, W, H, true, false)
      // order labels sit left of the quick-trade buttons when those are shown
      for (const o of s.orders) this.order(ctx, c, o, W, s.quick != null ? W - 32 : W - 8)
      if (s.quick != null) this.quick(ctx, c, s.quick, W, s.hover)
      if (s.cursorTime != null) {
        const p = toXY(c, { time: s.cursorTime, price: 0 })
        if (p && p.x < W) {
          ctx.fillStyle = "rgba(12,11,11,0.35)"
          ctx.fillRect(p.x, 0, W - p.x, H)
          ctx.strokeStyle = "rgba(255,154,31,0.7)"
          ctx.setLineDash([4, 4])
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(Math.round(p.x) + 0.5, 0)
          ctx.lineTo(Math.round(p.x) + 0.5, H)
          ctx.stroke()
          ctx.setLineDash([])
        }
      }
    })
  }

  private overlay(ctx: CanvasRenderingContext2D, c: Ctx, o: Overlay) {
    const a = toXY(c, o.a)
    const b = toXY(c, o.b)
    if (!a || !b) return
    ctx.strokeStyle = o.color
    ctx.lineWidth = 1.5
    ctx.setLineDash(o.dashed ? [5, 4] : [])
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    ctx.setLineDash([])
    for (const p of [a, b]) {
      ctx.fillStyle = o.color
      ctx.beginPath()
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    if (o.label) {
      if (o.side) label(ctx, o.label, b.x, b.y + (o.side === "above" ? -13 : 13), o.color, "#0c0b0b", "center")
      else label(ctx, o.label, (a.x + b.x) / 2, (a.y + b.y) / 2 - 12, o.color, "#0c0b0b", "center")
    }
  }

  private order(ctx: CanvasRenderingContext2D, c: Ctx, o: OrderLine, W: number, labelRight: number) {
    const y = c.series.priceToCoordinate(o.price)
    if (y == null) return
    ctx.strokeStyle = o.color
    ctx.lineWidth = 1
    ctx.setLineDash(o.dashed ? [6, 4] : [])
    ctx.beginPath()
    ctx.moveTo(0, Math.round(y) + 0.5)
    ctx.lineTo(W, Math.round(y) + 0.5)
    ctx.stroke()
    ctx.setLineDash([])
    label(ctx, o.label, labelRight, y, o.color, "#0c0b0b", "right")
  }

  private quick(ctx: CanvasRenderingContext2D, c: Ctx, price: number, W: number, hover: string | null) {
    const y = c.series.priceToCoordinate(price)
    if (y == null) return
    const q = quickBoxes(y, W)
    for (const side of ["buy", "sell"] as const) {
      const b = q[side]
      const col = side === "buy" ? UP : DOWN
      const on = hover === `quick:${side}`
      ctx.fillStyle = on ? col : alpha(col, 0.22)
      ctx.strokeStyle = col
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(b.x + 0.5, b.y + 0.5, b.s - 1, b.s - 1, 4)
      ctx.fill()
      ctx.stroke()
      // arrow: up for long, down for short
      const cx = b.x + b.s / 2
      const top = b.y + 5
      const bot = b.y + b.s - 5
      ctx.fillStyle = on ? "#0c0b0b" : col
      ctx.beginPath()
      if (side === "buy") { ctx.moveTo(cx, top); ctx.lineTo(cx + 5, bot); ctx.lineTo(cx - 5, bot) }
      else { ctx.moveTo(cx, bot); ctx.lineTo(cx + 5, top); ctx.lineTo(cx - 5, top) }
      ctx.closePath()
      ctx.fill()
    }
  }

  private handles(ctx: CanvasRenderingContext2D, pts: (XY | null)[], color: string) {
    for (const p of pts) {
      if (!p) continue
      ctx.fillStyle = "#0c0b0b"
      ctx.strokeStyle = color
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  private drawing(ctx: CanvasRenderingContext2D, c: Ctx, d: Drawing, W: number, H: number, selected: boolean, hover: boolean) {
    const xy = d.pts.map((p) => toXY(c, p))
    ctx.strokeStyle = d.color
    ctx.fillStyle = d.color
    ctx.lineWidth = d.width + (hover ? 0.5 : 0)
    ctx.setLineDash([])
    const line = (a: XY, b: XY) => {
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    const fmt = (p: number) => p.toFixed(c.digits)
    switch (d.type) {
      case "trend":
      case "ray":
      case "extended": {
        const [a, b] = xy
        if (!a) return
        if (!b) return this.handles(ctx, [a], d.color)
        if (d.type === "trend") line(a, b)
        else {
          const [s, e] = extendLine(a, b, W, H, d.type === "extended")
          line(s, e)
        }
        if (selected) this.handles(ctx, [a, b], d.color)
        return
      }
      case "hline":
      case "hray": {
        const a = xy[0]
        if (!a) return
        line({ x: d.type === "hline" ? 0 : a.x, y: a.y }, { x: W, y: a.y })
        label(ctx, fmt(d.pts[0].price), W - 8, a.y, d.color, "#0c0b0b", "right")
        if (selected) this.handles(ctx, [a], d.color)
        return
      }
      case "vline": {
        const a = xy[0]
        if (!a) return
        line({ x: a.x, y: 0 }, { x: a.x, y: H })
        if (selected) this.handles(ctx, [a], d.color)
        return
      }
      case "rect": {
        const [a, b] = xy
        if (!a || !b) return
        ctx.fillStyle = alpha(d.color, 0.14)
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
        if (selected) this.handles(ctx, [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }], d.color)
        return
      }
      case "fib": {
        const [a, b] = xy
        if (!a || !b) return
        const p0 = d.pts[0].price
        const p1 = d.pts[1].price
        const x0 = Math.min(a.x, b.x)
        ctx.lineWidth = 1
        FIB_LEVELS.forEach((lvl, i) => {
          const price = p1 + (p0 - p1) * lvl
          const y = c.series.priceToCoordinate(price)
          if (y == null) return
          ctx.strokeStyle = FIB_COLORS[i]
          line({ x: x0, y }, { x: W, y })
          ctx.font = FONT
          ctx.fillStyle = FIB_COLORS[i]
          ctx.textBaseline = "bottom"
          ctx.fillText(`${lvl} (${fmt(price)})`, x0 + 4, y - 2)
        })
        ctx.strokeStyle = d.color
        ctx.setLineDash([4, 4])
        line(a, b)
        ctx.setLineDash([])
        if (selected) this.handles(ctx, [a, b], d.color)
        return
      }
      case "long":
      case "short": {
        const [e, t, s] = xy
        if (!e || !t || !s) return
        const x1 = t.x
        const w = x1 - e.x
        ctx.fillStyle = alpha(UP, 0.18)
        ctx.fillRect(e.x, Math.min(e.y, t.y), w, Math.abs(t.y - e.y))
        ctx.fillStyle = alpha(DOWN, 0.18)
        ctx.fillRect(e.x, Math.min(e.y, s.y), w, Math.abs(s.y - e.y))
        ctx.strokeStyle = "#9aa8a5"
        ctx.lineWidth = 1
        line({ x: e.x, y: e.y }, { x: x1, y: e.y })
        const entry = d.pts[0].price
        const tp = d.pts[1].price
        const sl = d.pts[2].price
        const rr = Math.abs(tp - entry) / Math.max(Math.abs(entry - sl), 1e-9)
        const mid = e.x + w / 2
        label(ctx, `Target ${fmt(tp)}  ${(((tp - entry) / entry) * 100).toFixed(2)}%`, mid, t.y + (t.y < e.y ? -11 : 11), UP, "#04140e", "center")
        label(ctx, `Stop ${fmt(sl)}  ${(((sl - entry) / entry) * 100).toFixed(2)}%`, mid, s.y + (s.y > e.y ? 11 : -11), DOWN, "#200604", "center")
        label(ctx, `${d.type === "long" ? "Long" : "Short"} ${fmt(entry)}  R:R ${rr.toFixed(2)}`, mid, e.y, "#ecf2f0", "#0c0b0b", "center")
        if (selected) this.handles(ctx, [e, { x: e.x, y: t.y }, { x: e.x, y: s.y }, { x: x1, y: e.y }], "#ecf2f0")
        return
      }
      case "text": {
        const a = xy[0]
        if (!a) return
        ctx.font = "13px 'Figtree Variable', sans-serif"
        ctx.fillStyle = d.color
        ctx.textBaseline = "middle"
        ctx.fillText(d.text || "Text", a.x, a.y)
        if (selected) {
          const w = ctx.measureText(d.text || "Text").width
          ctx.strokeStyle = d.color
          ctx.setLineDash([3, 3])
          ctx.strokeRect(a.x - 4, a.y - 11, w + 8, 22)
          ctx.setLineDash([])
        }
        return
      }
      case "measure": {
        const [a, b] = xy
        if (!a || !b) return
        const up = d.pts[1].price >= d.pts[0].price
        const col = up ? UP : DOWN
        ctx.fillStyle = alpha(col, 0.16)
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
        ctx.strokeStyle = col
        ctx.lineWidth = 1
        line({ x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 })
        line({ x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y })
        const diff = d.pts[1].price - d.pts[0].price
        const bars = Math.round(c.index.toLogical(d.pts[1].time) - c.index.toLogical(d.pts[0].time))
        const secs = Math.abs(d.pts[1].time - d.pts[0].time)
        const dur = secs >= 86400 ? `${(secs / 86400).toFixed(1)}d` : secs >= 3600 ? `${(secs / 3600).toFixed(1)}h` : `${Math.round(secs / 60)}m`
        label(ctx, `${diff >= 0 ? "+" : ""}${fmt(diff)} (${((diff / d.pts[0].price) * 100).toFixed(2)}%)  ${bars} bars, ${dur}`, (a.x + b.x) / 2, Math.max(a.y, b.y) + 14, col, "#0c0b0b", "center")
        return
      }
    }
  }
}

class PaneView implements IPrimitivePaneView {
  private r: Renderer
  constructor(owner: DrawingPrimitive) {
    this.r = new Renderer(owner)
  }
  zOrder() {
    return "top" as const
  }
  renderer() {
    return this.r
  }
}

class BackgroundView implements IPrimitivePaneView {
  constructor(private owner: DrawingPrimitive) {}
  zOrder() {
    return "bottom" as const
  }
  renderer() {
    const owner = this.owner
    return {
      draw() {},
      drawBackground(target: CanvasRenderingTarget2D) {
        new Renderer(owner).drawBackground(target)
      },
    }
  }
}

export class DrawingPrimitive implements ISeriesPrimitive<Time> {
  ctx: Ctx | null = null
  state: RenderState = { drawings: [], draft: null, selected: null, hover: null, orders: [], overlays: [], sessions: [], zones: [], hidden: false, cursorTime: null, quick: null }
  private views: IPrimitivePaneView[]
  private requestUpdate: (() => void) | null = null

  constructor(public index: TimeIndex, public digits: number) {
    this.views = [new BackgroundView(this), new PaneView(this)]
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.ctx = { chart: p.chart, series: p.series, index: this.index, digits: this.digits }
    this.requestUpdate = p.requestUpdate
  }

  detached() {
    this.ctx = null
    this.requestUpdate = null
  }

  paneViews() {
    return this.views
  }

  setDigits(d: number) {
    this.digits = d
    if (this.ctx) this.ctx.digits = d
  }

  update(patch: Partial<RenderState>) {
    this.state = { ...this.state, ...patch }
    this.requestUpdate?.()
  }
}

// ---------- hit testing ----------

export type Hit =
  | { kind: "handle"; id: string; index: number }
  | { kind: "body"; id: string }
  | { kind: "order"; id: string; line: OrderLine["kind"] }
  | { kind: "quick"; id: string; side: "buy" | "sell" }

export function hitTest(c: Ctx, st: RenderState, p: XY, W: number, H: number): Hit | null {
  const TOL = 6
  if (st.quick != null) {
    const y = c.series.priceToCoordinate(st.quick)
    if (y != null) {
      const q = quickBoxes(y, W)
      for (const side of ["buy", "sell"] as const) {
        const b = q[side]
        if (p.x >= b.x && p.x <= b.x + b.s && p.y >= b.y && p.y <= b.y + b.s) return { kind: "quick", id: `quick:${side}`, side }
      }
    }
  }
  for (const o of st.orders) {
    if (!o.draggable) continue
    const y = c.series.priceToCoordinate(o.price)
    if (y != null && Math.abs(y - p.y) <= TOL) return { kind: "order", id: o.id, line: o.kind }
  }
  if (st.hidden) return null
  const list = [...st.drawings].reverse()
  // Handles of the selected drawing come first.
  const sel = list.find((d) => d.id === st.selected)
  if (sel) {
    const hs = handlePoints(c, sel)
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i]
      if (h && Math.hypot(h.x - p.x, h.y - p.y) <= TOL + 2) return { kind: "handle", id: sel.id, index: i }
    }
  }
  for (const d of list) {
    if (bodyHit(c, d, p, W, H, TOL)) return { kind: "body", id: d.id }
  }
  return null
}

export function handlePoints(c: Ctx, d: Drawing): (XY | null)[] {
  const xy = d.pts.map((p) => toXY(c, p))
  if (d.type === "rect" && xy[0] && xy[1]) return [xy[0], xy[1], { x: xy[0].x, y: xy[1].y }, { x: xy[1].x, y: xy[0].y }]
  if ((d.type === "long" || d.type === "short") && xy[0] && xy[1] && xy[2]) {
    return [xy[0], { x: xy[0].x, y: xy[1].y }, { x: xy[0].x, y: xy[2].y }, { x: xy[1].x, y: xy[0].y }]
  }
  return xy
}

function bodyHit(c: Ctx, d: Drawing, p: XY, W: number, H: number, tol: number) {
  const xy = d.pts.map((pt) => toXY(c, pt))
  const [a, b, s] = xy
  if (!a) return false
  switch (d.type) {
    case "trend":
      return !!b && distToSegment(p, a, b) <= tol
    case "ray":
    case "extended": {
      if (!b) return false
      const [s0, e0] = extendLine(a, b, W, H, d.type === "extended")
      return distToSegment(p, s0, e0) <= tol
    }
    case "hline":
      return Math.abs(p.y - a.y) <= tol
    case "hray":
      return Math.abs(p.y - a.y) <= tol && p.x >= a.x - tol
    case "vline":
      return Math.abs(p.x - a.x) <= tol
    case "rect":
    case "measure":
    case "fib": {
      if (!b) return false
      const x0 = Math.min(a.x, b.x) - tol
      const x1 = (d.type === "fib" ? W : Math.max(a.x, b.x)) + tol
      const y0 = Math.min(a.y, b.y) - tol
      const y1 = Math.max(a.y, b.y) + tol
      return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1
    }
    case "long":
    case "short": {
      if (!b || !s) return false
      const y0 = Math.min(b.y, s.y)
      const y1 = Math.max(b.y, s.y)
      return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= y0 && p.y <= y1
    }
    case "text":
      return p.x >= a.x - 4 && p.x <= a.x + 8 * (d.text?.length || 4) + 4 && Math.abs(p.y - a.y) <= 11
  }
}

/** Apply a handle drag to a drawing's points. */
export function moveHandle(d: Drawing, index: number, pt: Pt): Pt[] {
  const pts = d.pts.map((p) => ({ ...p }))
  if (d.type === "rect") {
    if (index === 0) pts[0] = pt
    else if (index === 1) pts[1] = pt
    else if (index === 2) { pts[0].time = pt.time; pts[1].price = pt.price }
    else { pts[1].time = pt.time; pts[0].price = pt.price }
    return pts
  }
  if (d.type === "long" || d.type === "short") {
    if (index === 0) {
      // move entry: keep distances to target and stop
      const dp = pt.price - pts[0].price
      const dt = pt.time - pts[0].time
      return [pt, { time: pts[1].time + dt, price: pts[1].price + dp }, { time: pts[2].time + dt, price: pts[2].price + dp }]
    }
    if (index === 1) pts[1].price = pt.price
    else if (index === 2) pts[2].price = pt.price
    else { pts[1].time = pt.time; pts[2].time = pt.time }
    return pts
  }
  pts[index] = pt
  return pts
}

export const newId = () => Math.random().toString(36).slice(2, 10)
