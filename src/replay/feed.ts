// Bar source for one symbol on one timeframe, in live or replay mode.
//
// Replay: the cursor is a UTC time; every bar that closed at or before it is known. Bars of the
// display timeframe that closed earlier come from the store. The bar still forming at the cursor is
// built from bars of the lowest timeframe available at that date (the "base"), one base bar per step,
// so an H1 candle grows minute by minute when M1 data exists.
import { api, TF_ORDER, TF_SEC, type Bar, type Coverage, type Tf } from "@/lib/api"
import { aggregate, floorTf } from "@/lib/time"

export function chooseBase(symbol: string, tf: Tf, at: number, coverage: Coverage[], maxBase: Tf = "M1"): Tf {
  const minIdx = TF_ORDER.indexOf(maxBase)
  for (const cand of TF_ORDER) {
    if (TF_ORDER.indexOf(cand) < minIdx) continue
    if (TF_SEC[cand] > TF_SEC[tf]) break
    const c = coverage.find((x) => x.sym === symbol && x.tf === cand)
    if (c && c.first <= at && c.last >= at - 7 * 86400) return cand
  }
  return tf
}

export interface StepResult {
  consumed: Bar[] // base bars that closed during this step (for order fills)
  changed: Bar[] // display bars to upsert
  newBar: boolean
}

export class Feed {
  bars: Bar[] = []
  mode: "live" | "replay" = "live"
  cursor = 0
  base: Tf
  hasOlder = true
  private ahead: Bar[] = []
  private aheadIdx = 0
  private aheadDone = false
  private fetching: Promise<void> | null = null
  private forming: Bar[] = []
  private formingKey = -1
  private loadingOlder = false

  constructor(public symbol: string, public tf: Tf) {
    this.base = tf
  }

  get step() {
    return TF_SEC[this.tf]
  }
  get baseSec() {
    return TF_SEC[this.base]
  }

  // ---------- live ----------

  async loadLive(limit = 1500) {
    this.mode = "live"
    this.bars = await api.barsBefore(this.symbol, this.tf, undefined, limit)
    this.hasOlder = this.bars.length >= limit * 0.9
    return this.bars
  }

  /** Poll MT5 through the server. Returns bars to upsert. */
  async pollLive() {
    const last = this.bars[this.bars.length - 1]
    const r = await api.latest(this.symbol, this.tf, last?.time)
    const out: Bar[] = []
    for (const b of r.bars) {
      const cur = this.bars[this.bars.length - 1]
      if (!cur || b.time > cur.time) { this.bars.push(b); out.push(b) }
      else if (b.time === cur.time) { this.bars[this.bars.length - 1] = b; out.push(b) }
    }
    return { bars: out, live: r.live, error: r.error }
  }

  async loadOlder(limit = 1500) {
    if (!this.hasOlder || this.loadingOlder || !this.bars.length) return []
    this.loadingOlder = true
    try {
      const older = await api.barsBefore(this.symbol, this.tf, this.bars[0].time, limit)
      this.hasOlder = older.length >= limit * 0.9
      this.bars = [...older, ...this.bars]
      return older
    } finally {
      this.loadingOlder = false
    }
  }

  // ---------- replay ----------

  /** Start (or restart) replay so the cursor sits at `at`. */
  async startReplay(at: number, coverage: Coverage[], maxBase: Tf = "M1", limit = 1500) {
    this.mode = "replay"
    this.base = chooseBase(this.symbol, this.tf, at, coverage, maxBase)
    const cursor = floorTf(at, this.base)
    this.cursor = cursor
    const key = floorTf(cursor, this.tf)
    const [done, formingBase, ahead] = await Promise.all([
      api.barsBefore(this.symbol, this.tf, key, limit),
      key < cursor ? api.barsRange(this.symbol, this.base, key, cursor) : Promise.resolve([] as Bar[]),
      api.barsFrom(this.symbol, this.base, cursor, 3000),
    ])
    this.hasOlder = done.length >= limit * 0.9
    this.forming = formingBase
    this.formingKey = key
    this.bars = done
    const f = aggregate(formingBase, key)
    if (f) this.bars = [...done, f]
    this.ahead = ahead
    this.aheadIdx = 0
    this.aheadDone = ahead.length < 3000
    return this.bars
  }

  private prefetch() {
    if (this.fetching || this.aheadDone) return this.fetching
    const last = this.ahead[this.ahead.length - 1]
    if (!last) { this.aheadDone = true; return null }
    this.fetching = api.barsFrom(this.symbol, this.base, last.time + 1, 3000).then((more) => {
      this.ahead = [...this.ahead.slice(this.aheadIdx), ...more]
      this.aheadIdx = 0
      this.aheadDone = more.length < 3000
    }).finally(() => { this.fetching = null })
    return this.fetching
  }

  /** Time the next base bar closes, or null at the end of data. */
  async nextClose(): Promise<number | null> {
    if (this.aheadIdx >= this.ahead.length) {
      if (this.aheadDone) return null
      await this.prefetch()
      if (this.aheadIdx >= this.ahead.length) return null
    }
    return this.ahead[this.aheadIdx].time + this.baseSec
  }

  get atEnd() {
    return this.aheadDone && this.aheadIdx >= this.ahead.length
  }

  /** Consume base bars until the cursor reaches `t`. */
  async advanceTo(t: number): Promise<StepResult> {
    const res: StepResult = { consumed: [], changed: [], newBar: false }
    for (;;) {
      if (this.ahead.length - this.aheadIdx < 600) this.prefetch()
      if (this.aheadIdx >= this.ahead.length) {
        if (this.aheadDone) break
        await this.prefetch()
        if (this.aheadIdx >= this.ahead.length) break
      }
      const b = this.ahead[this.aheadIdx]
      if (b.time + this.baseSec > t) break
      this.aheadIdx++
      res.consumed.push(b)
      const key = floorTf(b.time, this.tf)
      if (key !== this.formingKey) {
        this.forming = []
        this.formingKey = key
        res.newBar = true
      }
      this.forming.push(b)
      const f = aggregate(this.forming, key)!
      const last = this.bars[this.bars.length - 1]
      if (last && last.time === key) this.bars[this.bars.length - 1] = f
      else this.bars.push(f)
      const prev = res.changed[res.changed.length - 1]
      if (prev && prev.time === key) res.changed[res.changed.length - 1] = f
      else res.changed.push(f)
    }
    this.cursor = Math.max(this.cursor, t)
    return res
  }

  /** One base bar forward. */
  async stepBase(): Promise<StepResult | null> {
    const t = await this.nextClose()
    if (t == null) return null
    return this.advanceTo(t)
  }

  /** Forward to the close of the current display bar (or the next one if it just closed). */
  async stepBar(): Promise<StepResult | null> {
    const t = await this.nextClose()
    if (t == null) return null
    const end = floorTf(t - 1, this.tf) + TF_SEC[this.tf]
    return this.advanceTo(end)
  }

  /** The newest bar known at the cursor (the forming one in replay). */
  get lastBar(): Bar | null {
    return this.bars[this.bars.length - 1] ?? null
  }

  /** The last consumed base bar, used as the "current price" for orders. */
  get priceBar(): Bar | null {
    if (this.mode === "replay") return this.ahead[this.aheadIdx - 1] ?? this.forming[this.forming.length - 1] ?? this.lastBar
    return this.lastBar
  }
}
