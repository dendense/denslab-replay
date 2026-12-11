import type {
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts"

/** Time left in a candle, as m:ss, h:mm:ss. */
export function fmtCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const mm = String(m).padStart(2, "0")
  const ss = String(r).padStart(2, "0")
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * Seconds until the last candle closes, or null when that candle is not forming any more
 * (market closed, or data behind the clock).
 */
export function candleRemaining(lastTime: number | undefined, stepSec: number, now: number): number | null {
  if (lastTime == null) return null
  const left = lastTime + stepSec - now
  return left > 0 && left <= stepSec ? left : null
}

// The last-price label is about 19px tall; the countdown sits right under it.
const OFFSET = 19

class CountdownAxisView implements ISeriesPrimitiveAxisView {
  constructor(private p: CountdownPrimitive) {}
  coordinate() {
    const y = this.p.series?.priceToCoordinate(this.p.price)
    return y == null ? -100 : y + OFFSET
  }
  text() { return this.p.text }
  textColor() { return this.p.fg }
  backColor() { return this.p.bg }
  visible() { return !!this.p.text }
  tickVisible() { return false }
}

/** Candle close countdown drawn on the price axis under the last-price label. */
export class CountdownPrimitive implements ISeriesPrimitive<Time> {
  series: ISeriesApi<"Candlestick"> | null = null
  price = 0
  text = ""
  bg = "#2a302f"
  fg = "#ecf2f0"
  private views = [new CountdownAxisView(this)]
  private requestUpdate?: () => void

  attached(p: SeriesAttachedParameter<Time>) {
    this.series = p.series as ISeriesApi<"Candlestick">
    this.requestUpdate = p.requestUpdate
  }
  detached() {
    this.series = null
  }
  priceAxisViews() {
    return this.views
  }

  set(price: number, text: string, bg: string, fg: string) {
    if (price === this.price && text === this.text && bg === this.bg) return
    Object.assign(this, { price, text, bg, fg })
    this.requestUpdate?.()
  }
}
