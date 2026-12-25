import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { api, TF_SEC, TF_ORDER, type AppConfig, type Bar, type Coverage, type Health, type Tf, type SavedSession } from "@/lib/api"
import { floorTf, sessionOf } from "@/lib/time"
import { ChartPane, type PaneApi } from "@/components/ChartPane"
import { ToolRail, TOOL_KEYS } from "@/components/ToolRail"
import { TopBar } from "@/components/TopBar"
import { StatusBar } from "@/components/StatusBar"
import { ReplayBar } from "@/components/ReplayBar"
import { TradePanel } from "@/components/TradePanel"
import { DataDialog } from "@/components/DataDialog"
import { StatsDialog } from "@/components/StatsDialog"
import { SettingsDialog, DEFAULT_SETTINGS, FVG_TFS, mergeSettings, type Settings, type FvgTf } from "@/components/SettingsDialog"
import { EMA_COLORS } from "@/components/IndicatorMenu"
import { atrAt, emaSeries, fvgs, macd, rsi } from "@/lib/indicators"
import { IfvgPanel, IFVG_COLORS } from "@/components/IfvgPanel"
import { detectIfvg, type IfvgResult, type IfvgSetup } from "@/lib/ifvg"
import { ReplayStartDialog } from "@/components/ReplayStartDialog"
import { Feed } from "@/replay/feed"
import { detectSmt } from "@/replay/smt"
import * as broker from "@/replay/broker"
import { advance as paperAdvance, type PaperState, type Seen } from "@/replay/paper"
import type { Drawing, OrderLine, Overlay, Segment, SessionBox, ToolId, Zone } from "@/chart/drawings"
import { UP, DOWN } from "@/chart/drawings"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function App() {
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [coverage, setCoverage] = useState<Coverage[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS)
  const [error, setError] = useState<string | null>(null)

  const [symbol, setSymbol] = useState("XAUUSD")
  const [tf, setTf] = useState<Tf>("M15")
  const [smt, setSmt] = useState(true)

  const [tool, setTool] = useState<ToolId>("cursor")
  const [magnet, setMagnet] = useState(false)
  const [locked, setLocked] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [activePane, setActivePane] = useState<"main" | "pair">("main")

  const [mode, setMode] = useState<"live" | "replay">("live")
  const [cursor, setCursor] = useState(0)
  const [startCursor, setStartCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)
  const [loadToken, setLoadToken] = useState(0)
  const [liveOk, setLiveOk] = useState(false)
  const [base, setBase] = useState<Tf>("M15")
  const [atEnd, setAtEnd] = useState(false)

  const [account, setAccountState] = useState(() => broker.newAccount(DEFAULT_SETTINGS.balance))
  const accRef = useRef(account)
  // Account history over replay time, so stepping back restores balance, positions and orders as
  // they were at that moment. Each entry is the state from time `t` on.
  const accHist = useRef<{ t: number; acc: broker.AccountState }[]>([])
  // Live paper trading: the account of `paper.current.symbol`, saved under kv `paper:<symbol>`.
  const paper = useRef<{ symbol: string; seen: Seen | null; dirty: boolean } | null>(null)
  const savePaper = () => {
    const pc = paper.current
    if (!pc) return
    pc.dirty = false
    api.kvSet(`paper:${pc.symbol}`, { acc: accRef.current, seen: pc.seen } satisfies PaperState).catch(() => {})
  }
  const saveTimer = useRef(0)
  const setAccount = (a: broker.AccountState, at = cursorRef.current) => {
    accRef.current = a
    setAccountState(a)
    if (paper.current) {
      paper.current.dirty = true
      clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(savePaper, 300)
      return
    }
    const h = accHist.current
    if (h[h.length - 1]?.acc !== a) h.push({ t: at, acc: a })
    if (h.length > 20000) h.splice(1, h.length - 20000)
  }
  const [session, setSession] = useState<{ id: string; name: string } | null>(null)
  const [, setTick] = useState(0) // re-render after steps so the panel sees the new price

  const [dlg, setDlg] = useState<null | "data" | "stats" | "settings" | "replay">(null)

  const mainPane = useRef<PaneApi | null>(null)
  const pairPane = useRef<PaneApi | null>(null)
  const feed = useRef<Feed | null>(null)
  const pairFeed = useRef<Feed | null>(null)
  const cursorRef = useRef(0)
  const playingRef = useRef(false)
  const busy = useRef(false)
  const [paneGen, setPaneGen] = useState(0)
  if (import.meta.env.DEV) Object.assign(window, { __replay: { mainPane, pairPane, feed, pairFeed, paper, accRef } })

  const info = cfg?.symbols[symbol]
  const pair = info?.pair && cfg?.symbols[info.pair] ? info.pair : null
  const pairInfo = pair ? cfg!.symbols[pair] : null
  const fixedSpread = settings.spreadMode === "fixed" ? settings.fixedSpread[symbol] ?? null : null
  const spec = useMemo<broker.SymbolSpec | null>(
    () => (info ? { digits: info.digits, contractSize: info.contractSize, spreadPoints: fixedSpread } : null),
    [info, fixedSpread],
  )

  const setSettings = (s: Settings) => {
    setSettingsState(s)
    api.kvSet("settings", s).catch(() => {})
  }

  // ---------- boot ----------
  useEffect(() => {
    Promise.all([api.config(), api.coverage(), api.kvGet<Settings>("settings")])
      .then(([c, cov, s]) => {
        setCfg(c)
        setCoverage(cov)
        if (s) setSettingsState(mergeSettings(s))
        if (!c.timeframes.includes("M15")) setTf(c.timeframes[0])
      })
      .catch((e) => setError(`API not reachable: ${e.message}`))
    const ping = () => api.health().then(setHealth).catch(() => setHealth(null))
    ping()
    const id = setInterval(ping, 5000)
    return () => clearInterval(id)
  }, [])

  const refreshCoverage = useCallback(() => api.coverage().then(setCoverage).catch(() => {}), [])

  // ---------- overlays: SMT + sessions + order lines ----------
  const redrawOverlays = useCallback(() => {
    const m = mainPane.current?.ctrl
    const f = feed.current
    if (!m || !f) return
    // session shading (intraday only)
    if (settings.sessions && TF_SEC[f.tf] <= 3600 && m.bars.length) {
      const boxes: SessionBox[] = []
      const from = floorTf(m.bars[0].time, "D1")
      const to = m.bars[m.bars.length - 1].time
      for (let d = from; d <= to; d += 86400) {
        const dow = new Date(d * 1000).getUTCDay()
        if (dow === 0 || dow === 6) continue
        boxes.push({ from: d, to: d + 7 * 3600, color: "rgba(235,227,165,0.035)", label: "Asia" })
        boxes.push({ from: d + 7 * 3600, to: d + 12 * 3600, color: "rgba(25,163,164,0.05)", label: "London" })
        boxes.push({ from: d + 12 * 3600, to: d + 21 * 3600, color: "rgba(69,110,209,0.055)", label: "New York" })
      }
      m.setSessions(boxes)
    } else m.setSessions([])

    const p = pairPane.current?.ctrl
    const pf = pairFeed.current
    if (!smt || !p || !pf || !pf.bars.length) {
      m.setOverlays([])
      return
    }
    const cut = (bars: typeof f.bars) => (f.mode === "replay" ? bars.slice(0, -1) : bars).slice(-800)
    const list = detectSmt(cut(f.bars), cut(pf.bars), f.step, settings.smtStrength)
    const oa: Overlay[] = []
    const ob: Overlay[] = []
    for (const s of list.slice(-40)) {
      const col = s.kind === "bullish" ? UP : DOWN
      const lbl = s.kind === "bullish" ? "SMT ▲" : "SMT ▼"
      const side = s.kind === "bullish" ? "below" : "above"
      oa.push({ a: s.a[0], b: s.a[1], color: col, label: lbl, side })
      ob.push({ a: s.b[0], b: s.b[1], color: col, label: lbl, side })
    }
    m.setOverlays(oa)
    p.setOverlays(ob)
  }, [smt, settings.sessions, settings.smtStrength])

  const redrawOrders = useCallback((acc: broker.AccountState) => {
    const m = mainPane.current?.ctrl
    if (!m || !info) return
    const lines: OrderLine[] = []
    for (const p of acc.positions) {
      if (p.status !== "open" && p.status !== "pending") continue
      const tag = `#${p.id} ${p.side === "buy" ? "Buy" : "Sell"} ${p.lots}`
      lines.push({ id: p.id, kind: "entry", price: p.entry, color: p.side === "buy" ? "#19a3a4" : "#ff9a1f", label: p.status === "pending" ? `${tag} ${p.type}` : tag, draggable: p.status === "pending", dashed: p.status === "pending" })
      if (p.sl != null) lines.push({ id: p.id, kind: "sl", price: p.sl, color: DOWN, label: `SL #${p.id}`, draggable: true, dashed: true })
      if (p.tp != null) lines.push({ id: p.id, kind: "tp", price: p.tp, color: UP, label: `TP #${p.id}`, draggable: true, dashed: true })
    }
    m.setOrders(lines)
  }, [info])

  useEffect(() => { redrawOrders(account) }, [account, redrawOrders, paneGen])

  // ---------- candle close countdown ----------
  const updateCountdowns = useCallback(() => {
    const f = feed.current
    if (!f) return
    const now = f.mode === "replay" ? f.cursor : Date.now() / 1000
    mainPane.current?.ctrl.updateCountdown(now)
    pairPane.current?.ctrl.updateCountdown(now)
    mainPane.current?.ctrl.setQuick(f.mode === "replay" || paper.current != null)
  }, [])
  useEffect(() => {
    updateCountdowns()
    const id = setInterval(updateCountdowns, 500)
    return () => clearInterval(id)
  }, [updateCountdowns])

  // ---------- indicators ----------
  const ind = settings.indicators
  const indRef = useRef(ind)
  indRef.current = ind
  // Higher-timeframe bars for FVG, fetched up to the replay cursor only (no look-ahead).
  const fvgBars = useRef(new Map<FvgTf, { key: string; bucket: number; bars: Bar[] }>())

  // IFVG setups: recomputed when a candle closes or the data behind them changes.
  const ifvgCache = useRef<{ key: string; res: IfvgResult } | null>(null)
  const [ifvgSetup, setIfvgSetup] = useState<IfvgSetup | null>(null)

  const redrawIndicators = useCallback(() => {
    const m = mainPane.current?.ctrl
    const f = feed.current
    if (!m || !f) return
    const i = indRef.current
    const bars = m.bars
    for (const n of [50, 100, 200] as const) m.setEma(n, EMA_COLORS[n], i[`ema${n}`] ? emaSeries(bars, n) : null)
    m.setOscillators(i.macd ? macd(bars) : null, i.rsi ? rsi(bars) : null)

    const now = f.mode === "replay" ? f.cursor : Math.floor(Date.now() / 1000)
    const zones: Zone[] = []
    const segments: Segment[] = []
    // Bars of a higher timeframe up to `now`, from the cache; a new bucket is fetched once.
    const htfBars = (tf: FvgTf) => {
      const key = `${f.symbol}:${f.mode}`
      const bucket = floorTf(now, tf)
      const have = fvgBars.current.get(tf)
      if (!have || have.key !== key || have.bucket !== bucket) {
        // Placeholder so a burst of steps sends one request; redraw when it lands.
        fvgBars.current.set(tf, { key, bucket, bars: have?.key === key ? have.bars : [] })
        // Live polling only refreshes the chart timeframe, so bring this one up to date first.
        const fresh = f.mode === "live" ? api.latest(f.symbol, tf).catch(() => {}) : Promise.resolve()
        fresh.then(() => api.barsBefore(f.symbol, tf, f.mode === "replay" ? now : undefined, 600)).then((b) => {
          const cur = fvgBars.current.get(tf)
          if (cur && cur.key === key && cur.bucket === bucket) { cur.bars = b; redrawRef.current() }
        }).catch(() => {})
      }
      return fvgBars.current.get(tf)!.bars
    }
    for (const tf of FVG_TFS) {
      if (!i.fvg[tf]) continue
      for (const z of fvgs(htfBars(tf).slice(-300), TF_SEC[tf], now, bars, 12, i.fvgMinAtr)) {
        zones.push({ from: z.time, top: z.top, bottom: z.bottom, color: z.dir === "bull" ? "rgba(36,171,126,0.13)" : "rgba(226,73,66,0.13)", label: `FVG ${tf}` })
      }
    }

    if (i.ifvg.on && f.step <= TF_SEC.H1) {
      const htf = FVG_TFS.filter((t) => TF_SEC[t] > f.step).map((t) => ({ tf: t, sec: TF_SEC[t], bars: htfBars(t) }))
      const pb = pairFeed.current?.bars ?? []
      const span = (b: Bar[]) => `${b.length}/${b[0]?.time}/${b.at(-1)?.time}`
      const key = [f.symbol, f.tf, f.mode, floorTf(now, f.tf), span(bars), span(pb), ...htf.map((h) => span(h.bars)), JSON.stringify(i.ifvg)].join("|")
      if (ifvgCache.current?.key !== key) ifvgCache.current = { key, res: detectIfvg(bars, f.step, now, htf, pb, i.ifvg) }
      const { setups, liquidity } = ifvgCache.current.res
      const end = bars.at(-1)?.time ?? now
      const shown = setups.slice(-5)
      // A target that is also a session or daily level shares one line and label.
      const targets = new Map<number, string>()
      shown.forEach((s, k) => {
        const latest = k === shown.length - 1
        const col = s.status === "stopped" ? IFVG_COLORS.stopped : IFVG_COLORS[s.dir]
        segments.push({ from: s.gap.time, to: s.time + 6 * f.step, price: s.entry, color: col, width: 2, label: s.dir === "long" ? "IFVG ▲" : "IFVG ▼" })
        if (!latest || s.status === "stopped") return
        zones.push({ from: s.gap.time, to: s.time + f.step, top: s.gap.top, bottom: s.gap.bottom, color: "rgba(154,168,165,0.2)", label: "" })
        const levels = [["SL", s.sl, IFVG_COLORS.stopped, s.slTime], ["BE", s.be, IFVG_COLORS.be, s.time], ["TP1", s.tp1, IFVG_COLORS.tp, s.time], ["TP2", s.tp2, IFVG_COLORS.tp, s.time]] as const
        for (const [label, price, color, from] of levels) {
          if (price == null) continue
          if (liquidity.some((l) => l.price === price)) targets.set(price, label)
          else segments.push({ from, to: s.time + 12 * f.step, price, color, label, dashed: true })
        }
      })
      for (const l of liquidity) {
        const t = targets.get(l.price)
        segments.push({ from: l.time, to: end + 2 * f.step, price: l.price, color: t ? IFVG_COLORS.tp : IFVG_COLORS.liquidity, label: t ? `${t} · ${l.label}` : l.label, dashed: true })
      }
      setIfvgSetup(setups.at(-1) ?? null)
    } else setIfvgSetup(null)
    m.setZones(zones)
    m.setSegments(segments)
  }, [])
  const redrawRef = useRef(redrawIndicators)
  redrawRef.current = redrawIndicators

  useEffect(() => {
    mainPane.current?.ctrl.configureOscillators({ macd: ind.macd, rsi: ind.rsi })
    redrawIndicators()
  }, [ind, paneGen, redrawIndicators])

  // ---------- data loading ----------
  useEffect(() => {
    if (!cfg || !info) return
    let dead = false
    const f = new Feed(symbol, tf)
    const pf = pair && smt ? new Feed(pair, tf) : null
    feed.current = f
    pairFeed.current = pf
    setAtEnd(false)
    ;(async () => {
      try {
        if (mode === "live") {
          await Promise.all([f.loadLive(), pf?.loadLive()])
        } else {
          await Promise.all([
            f.startReplay(cursorRef.current, coverage, settings.maxBase),
            pf?.startReplay(cursorRef.current, coverage, settings.maxBase),
          ])
          setBase(f.base)
        }
        if (dead) return
        const m = mainPane.current?.ctrl
        const p = pairPane.current?.ctrl
        m?.setBars(f.bars, f.step)
        if (pf) p?.setBars(pf.bars, pf.step)
        if (mode === "live") { m?.fit(); m?.setCursorTime(null) }
        else m?.scrollToTime(f.bars.at(-1)?.time ?? cursorRef.current, 25)
        const r = m?.visibleTimeRange()
        if (r) p?.setVisibleTimeRange(r)
        redrawOverlays()
        redrawIndicators()
        setError(f.bars.length ? null : `No ${symbol} ${tf} bars in the database yet. Open Data to sync from MT5.`)
      } catch (e) {
        if (!dead) setError((e as Error).message)
      }
    })()
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, symbol, tf, smt, mode, loadToken, paneGen])

  // live polling
  useEffect(() => {
    if (mode !== "live" || !cfg) return
    let stop = false
    const tick = async () => {
      const f = feed.current
      if (!f || !f.bars.length) return
      try {
        const r = await f.pollLive()
        if (stop) return
        setLiveOk(r.live)
        if (r.bars.length) mainPane.current?.ctrl.upsertBars(r.bars)
        const pf = pairFeed.current
        if (pf?.bars.length) {
          const rp = await pf.pollLive()
          if (stop) return
          if (rp.bars.length) pairPane.current?.ctrl.upsertBars(rp.bars)
        }
        if (r.bars.length) { redrawOverlays(); redrawIndicators() }
      } catch { setLiveOk(false) }
    }
    const id = setInterval(tick, 2000)
    return () => { stop = true; clearInterval(id) }
  }, [mode, cfg, symbol, tf, smt, redrawOverlays, redrawIndicators])

  useEffect(() => { redrawOverlays() }, [redrawOverlays])

  // older bars on scroll
  const loadOlder = useCallback(async (which: "main" | "pair") => {
    const f = which === "main" ? feed.current : pairFeed.current
    const c = which === "main" ? mainPane.current?.ctrl : pairPane.current?.ctrl
    if (!f || !c) return
    const older = await f.loadOlder()
    if (older.length) { c.prependBars(older); redrawOverlays(); if (which === "main") redrawIndicators() }
  }, [redrawOverlays, redrawIndicators])

  // ---------- live paper trading ----------
  // Loads the symbol's paper account, then walks it through live M1 bars every 2s (catching up on
  // bars missed while the app was closed) and saves it when it changes.
  const specRef = useRef(spec)
  specRef.current = spec
  useEffect(() => {
    if (mode !== "live" || !info) return
    let stop = false
    let savedAt = 0
    const key = `paper:${symbol}`
    const save = () => {
      if (paper.current?.symbol !== symbol) return
      savedAt = Date.now()
      savePaper()
    }
    const tick = async () => {
      const spec = specRef.current
      if (!spec) return
      const pc = paper.current
      if (stop || !pc) return
      try {
        for (let page = 0; page < 40 && !stop; page++) {
          const r = await api.latest(symbol, "M1", pc.seen?.time)
          if (stop || paper.current !== pc) return
          const next = paperAdvance({ acc: accRef.current, seen: pc.seen }, r.bars, spec)
          pc.seen = next.seen
          if (next.acc !== accRef.current) setAccount(next.acc)
          if (r.bars.length < 500) break // caught up
        }
        const busy = accRef.current.positions.some((x) => x.status === "open" || x.status === "pending")
        if (pc.dirty || (busy && Date.now() - savedAt > 10000)) save()
      } catch { /* offline: try again next tick */ }
    }
    paper.current = null
    api.kvGet<PaperState>(key).then((st) => {
      if (stop) return
      paper.current = { symbol, seen: st?.seen ?? null, dirty: false }
      accRef.current = st?.acc ?? broker.newAccount(settings.balance)
      setAccountState(accRef.current)
      tick()
    }).catch(() => {})
    const id = setInterval(tick, 2000)
    return () => {
      stop = true
      clearInterval(id)
      clearTimeout(saveTimer.current)
      if (paper.current?.dirty) save()
      paper.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, symbol, !!info])

  const resetPaper = () => {
    if (!paper.current || !window.confirm(`Reset the ${symbol} paper account? Open trades and history are removed.`)) return
    setAccount(broker.newAccount(settings.balance))
  }

  // ---------- replay ----------
  const startReplay = (at: number, acc?: broker.AccountState) => {
    const t = Math.max(at, Date.parse(cfg!.range.from + "T00:00:00Z") / 1000)
    cursorRef.current = t
    setCursor(t)
    setStartCursor(t)
    setPlaying(false)
    if (paper.current?.dirty) savePaper()
    clearTimeout(saveTimer.current)
    paper.current = null // the live paper account stays saved; replay gets its own
    accHist.current = []
    setAccount(acc ?? broker.newAccount(settings.balance))
    if (!acc) setSession(null)
    setMode("replay")
    setLoadToken((n) => n + 1)
    setDlg(null)
  }

  const exitReplay = () => {
    setPlaying(false)
    setMode("live")
    mainPane.current?.ctrl.setOrders([])
  }

  const applyStep = useCallback(async (kind: "base" | "bar" | { to: number }) => {
    const f = feed.current
    if (!f || f.mode !== "replay" || busy.current || !spec) return false
    busy.current = true
    try {
      const r = kind === "base" ? await f.stepBase() : kind === "bar" ? await f.stepBar() : await f.advanceTo(kind.to)
      if (!r || (!r.consumed.length && typeof kind !== "object")) {
        setAtEnd(true)
        return false
      }
      const m = mainPane.current?.ctrl
      m?.upsertBars(r.changed)
      const pf = pairFeed.current
      if (pf) {
        const rp = await pf.advanceTo(f.cursor)
        pairPane.current?.ctrl.upsertBars(rp.changed)
      }
      for (const b of r.consumed) {
        const acc = broker.processBar(accRef.current, b, b.time + f.baseSec, spec).acc
        if (acc !== accRef.current) setAccount(acc, b.time + f.baseSec)
      }
      cursorRef.current = f.cursor
      setCursor(f.cursor)
      if (r.newBar) redrawOverlays()
      redrawIndicators()
      updateCountdowns()
      setTick((n) => n + 1)
      return true
    } finally {
      busy.current = false
    }
  }, [spec, redrawOverlays, redrawIndicators, updateCountdowns])

  /** Back to the open of the newest candle, so it disappears. Never before the replay start. */
  const stepBack = useCallback(() => {
    const f = feed.current
    const h = accHist.current
    if (!f || f.mode !== "replay" || busy.current || !h.length) return
    const t = Math.max(floorTf(f.cursor - 1, f.tf), h[0].t)
    if (t >= f.cursor) return
    setPlaying(false)
    while (h.length > 1 && h[h.length - 1].t > t) h.pop()
    accRef.current = h[h.length - 1].acc
    setAccountState(accRef.current)
    cursorRef.current = t
    setCursor(t)
    setAtEnd(false)
    setLoadToken((n) => n + 1) // reload both feeds at the new cursor
  }, [])

  const stepRef = useRef(applyStep)
  stepRef.current = applyStep
  const speedRef = useRef(speed)
  speedRef.current = speed
  useEffect(() => {
    playingRef.current = playing
    if (!playing) return
    let alive = true
    ;(async () => {
      while (alive && playingRef.current) {
        const t0 = performance.now()
        const ok = await stepRef.current("base")
        if (!ok) { setPlaying(false); break }
        await sleep(Math.max(0, 1000 / speedRef.current - (performance.now() - t0)))
      }
    })()
    return () => { alive = false }
  }, [playing])

  const jumpTo = async (t: number) => {
    setPlaying(false)
    if (t > cursorRef.current) {
      // forward: walk every bar so pending orders and stops still fill
      await applyStep({ to: t })
      redrawOverlays()
      mainPane.current?.ctrl.scrollToTime(cursorRef.current, 25)
    } else {
      const hasTrades = accRef.current.positions.length > 0
      if (hasTrades && !window.confirm("Going back in time resets this replay's trades. Continue?")) return
      startReplay(t)
    }
  }

  // ---------- trading ----------
  const priceBar = feed.current?.priceBar ?? null
  // Trading works in replay and, as paper trading on live prices, once the live account has loaded.
  const canTrade = mode === "replay" || paper.current?.symbol === symbol
  const nowT = () => (mode === "replay" ? cursorRef.current : Math.floor(Date.now() / 1000))
  const place = (args: broker.PlaceArgs) => {
    if (!priceBar || !spec || !canTrade) return
    setAccount(broker.place(accRef.current, args, priceBar, nowT(), spec))
  }
  const closePos = (id: string) => {
    if (!priceBar || !spec || !canTrade) return
    setAccount(broker.closePosition(accRef.current, id, priceBar, nowT(), spec))
  }
  const closeAll = () => {
    if (!priceBar || !spec || !canTrade) return
    let a = accRef.current
    for (const p of a.positions) if (p.status === "open" || p.status === "pending") a = broker.closePosition(a, p.id, priceBar, nowT(), spec)
    setAccount(a)
  }
  const onOrderDrag = (id: string, line: OrderLine["kind"], raw: number) => {
    const price = info ? Number(raw.toFixed(info.digits)) : raw
    const patch = line === "sl" ? { sl: price } : line === "tp" ? { tp: price } : { entry: price }
    setAccount(broker.modify(accRef.current, id, patch, spec ?? undefined))
  }
  /**
   * Market order from the buttons on the last-price line. The stop starts 1.5 × ATR(14) away and the
   * target at 2R, sized to the risk % in Settings; drag the SL and TP lines to move them.
   */
  const quickTrade = (side: broker.Side) => {
    const pb = feed.current?.priceBar
    const bars = mainPane.current?.ctrl.bars ?? []
    if (!canTrade || !pb || !spec || !info || !bars.length) return
    const px = side === "buy" ? pb.close + broker.spreadOf(spec, pb) : pb.close // fill: ask for longs
    const atr = atrAt(bars, bars.length - 1)
    const dist = atr > 0 ? atr * 1.5 : px * 0.002
    const dir = side === "buy" ? 1 : -1
    const round = (x: number) => Number(x.toFixed(info.digits))
    const sl = round(px - dir * dist)
    const tp = round(px + dir * dist * 2)
    const lots = broker.lotsForRisk((accRef.current.balance * settings.riskPct) / 100, px, sl, spec)
    place({ side, type: "market", lots, sl, tp, note: "chart" })
  }

  const useDrawing = (d: Drawing) => {
    if (!canTrade || !priceBar || !spec) {
      window.alert("The paper account is still loading. Try again in a moment.")
      return
    }
    const side = d.type === "long" ? "buy" : "sell"
    const entry = d.pts[0].price
    const tp = d.pts[1].price
    const sl = d.pts[2].price
    const px = priceBar.close
    const near = Math.abs(entry - px) <= px * 0.0002
    const type: broker.OrderType = near ? "market" : (side === "buy") === entry < px ? "limit" : "stop"
    const risk = (accRef.current.balance * settings.riskPct) / 100
    const lots = broker.lotsForRisk(risk, near ? px : entry, sl, spec)
    place({ side, type, lots, price: near ? undefined : entry, sl, tp, note: "from tool" })
  }

  const saveSession = async () => {
    if (mode !== "replay") return
    const id = session?.id ?? Math.random().toString(36).slice(2, 10)
    const name = session?.name ?? (window.prompt("Session name", `${symbol} ${new Date(startCursor * 1000).toISOString().slice(0, 10)}`) || "Session")
    const s: SavedSession = { id, name, symbol, tf, cursor: cursorRef.current, startCursor, account: accRef.current }
    await api.saveSession(s)
    setSession({ id, name })
  }
  const loadSession = async (id: string) => {
    const s = await api.session(id)
    setSymbol(s.symbol)
    setTf(s.tf)
    setSession({ id: s.id, name: s.name })
    startReplay(s.cursor, s.account)
    setStartCursor(s.startCursor)
  }

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || dlg) return
      const pane = activePane === "pair" ? pairPane.current : mainPane.current
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) pane?.redo()
        else pane?.undo()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (mode === "replay") {
        if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); return }
        if (e.key === "ArrowRight") { e.preventDefault(); applyStep(e.shiftKey ? "bar" : "base"); return }
        if (e.key === "ArrowLeft") { e.preventDefault(); stepBack(); return }
      }
      if (e.key === "Escape") setTool("cursor")
      const k = TOOL_KEYS[e.key.toLowerCase()]
      if (k && !e.shiftKey) setTool(k)
      if (e.key.toLowerCase() === "r" && e.shiftKey && mode === "live") setDlg("replay")
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [mode, applyStep, stepBack, activePane, dlg])

  const syncRange = useRef(false)
  const onMainRange = (r: { from: number; to: number } | null) => {
    if (!r || syncRange.current) return
    syncRange.current = true
    pairPane.current?.ctrl.setVisibleTimeRange(r)
    syncRange.current = false
  }
  const onPairRange = (r: { from: number; to: number } | null) => {
    if (!r || syncRange.current) return
    syncRange.current = true
    mainPane.current?.ctrl.setVisibleTimeRange(r)
    syncRange.current = false
  }

  const covFor = useMemo(() => {
    const c = coverage.filter((x) => x.sym === symbol)
    if (!c.length) return null
    return { first: Math.min(...c.map((x) => x.first)), last: Math.max(...c.map((x) => x.last)) }
  }, [coverage, symbol])

  if (!cfg || !info) {
    return (
      <div className="grid h-full place-items-center bg-background text-sm text-muted-foreground">
        {error ?? "Loading…"}
      </div>
    )
  }

  const tzMin = settings.tzMin

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <TopBar
        cfg={cfg}
        symbol={symbol}
        setSymbol={(s) => { setPlaying(false); if (mode === "replay" && accRef.current.positions.length && !window.confirm("Switching symbol ends this replay. Continue?")) return; setSymbol(s); if (mode === "replay") startReplay(cursorRef.current) }}
        tf={tf}
        setTf={(t) => { setPlaying(false); setTf(t) }}
        smt={smt}
        setSmt={setSmt}
        mode={mode}
        onReplay={() => { refreshCoverage(); setDlg("replay") }}
        onExitReplay={exitReplay}
        onData={() => setDlg("data")}
        onStats={() => setDlg("stats")}
        onSettings={() => setDlg("settings")}
        health={health}
        indicators={settings.indicators}
        setIndicators={(v) => setSettings({ ...settings, indicators: v })}
      />
      <div className="flex min-h-0 flex-1">
        <ToolRail
          tool={tool}
          setTool={setTool}
          magnet={magnet}
          setMagnet={setMagnet}
          locked={locked}
          setLocked={setLocked}
          hidden={hidden}
          setHidden={setHidden}
          onClear={() => { if (window.confirm("Remove all drawings on this chart?")) (activePane === "pair" ? pairPane : mainPane).current?.clearDrawings() }}
        />
        <main className="relative flex min-w-0 flex-1 flex-col bg-[var(--chart-canvas)]">
          <div className="relative min-h-0" style={{ flex: smt && pairInfo ? "62 1 0" : "1 1 0" }}>
            <ChartPane
              key={`main-${symbol}`}
              symbol={symbol}
              info={info}
              tf={tf}
              tool={tool}
              magnet={magnet}
              locked={locked}
              hidden={hidden}
              candles={settings.candles}
              tzMin={tzMin}
              active={activePane === "main"}
              onFocus={() => setActivePane("main")}
              onReady={(a) => { mainPane.current = a; if (a) setPaneGen((n) => n + 1) }}
              onToolDone={() => setTool("cursor")}
              onUseDrawing={useDrawing}
              events={{
                onNeedOlder: () => loadOlder("main"),
                onOrderDrag: (id, line, price) => onOrderDrag(id, line, price),
                onQuickTrade: (side) => quickTrade(side),
                onPickTime: (t) => startReplay(t),
                onRangeChange: onMainRange,
                onCrosshair: (_b, t) => pairPane.current?.ctrl.setCrosshairTime(t),
              }}
            />
            {ind.ifvg.on && (
              <IfvgPanel
                setup={ifvgSetup}
                supported={TF_SEC[tf] <= TF_SEC.H1}
                pair={smt ? pair : null}
                digits={info.digits}
                tzMin={tzMin}
                lots={ifvgSetup && spec ? broker.lotsForRisk((account.balance * settings.riskPct) / 100, ifvgSetup.entry, ifvgSetup.sl, spec) : null}
                riskPct={settings.riskPct}
              />
            )}
            {mode === "replay" && (
              <ReplayBar
                lift={((ind.macd ? 1 : 0) + (ind.rsi ? 1 : 0)) * 91}
                playing={playing}
                setPlaying={setPlaying}
                speed={speed}
                setSpeed={setSpeed}
                cursor={cursor}
                tzMin={tzMin}
                atEnd={atEnd}
                base={base}
                onStep={(k) => applyStep(k)}
                onBack={stepBack}
                canBack={cursor > (accHist.current[0]?.t ?? cursor)}
                onJump={jumpTo}
                onSave={saveSession}
                sessionName={session?.name}
                range={cfg.range}
              />
            )}
          </div>
          {smt && pairInfo && pair && (
            <div className="relative min-h-0 border-t-2 border-border" style={{ flex: "38 1 0" }}>
              <ChartPane
                key={`pair-${pair}`}
                symbol={pair}
                info={pairInfo}
                tf={tf}
                tool={tool}
                magnet={magnet}
                locked={locked}
                hidden={hidden}
                candles={settings.candles}
                tzMin={tzMin}
                compact
                active={activePane === "pair"}
                onFocus={() => setActivePane("pair")}
                badge={<span className="rounded bg-soft px-1.5 text-[10px] font-semibold uppercase tracking-wider text-soft-foreground">SMT</span>}
                onReady={(a) => { pairPane.current = a; if (a) setPaneGen((n) => n + 1) }}
                onToolDone={() => setTool("cursor")}
                events={{
                  onNeedOlder: () => loadOlder("pair"),
                  onRangeChange: onPairRange,
                  onCrosshair: (_b, t) => mainPane.current?.ctrl.setCrosshairTime(t),
                }}
              />
            </div>
          )}
          {error && (
            <div className="absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-xl border border-border bg-popover px-4 py-2.5 text-sm shadow-raised">
              {error}{" "}
              <button className="ml-2 font-semibold text-primary hover:underline" onClick={() => setDlg("data")}>Open Data</button>
            </div>
          )}
        </main>
        {spec && (mode === "replay" || paper.current) && (
          <TradePanel
            mode={mode}
            onReset={mode === "live" ? resetPaper : undefined}
            symbol={symbol}
            info={info}
            spec={spec}
            account={account}
            bar={priceBar}
            riskPct={settings.riskPct}
            onPlace={place}
            onClose={closePos}
            onCloseAll={closeAll}
            onModify={(id, patch) => setAccount(broker.modify(accRef.current, id, patch, spec))}
          />
        )}
      </div>
      <StatusBar
        mode={mode}
        cursor={cursor}
        tzMin={tzMin}
        live={mode === "replay" || liveOk}
        base={base}
        info={mode === "replay" ? `Replay from ${new Date(startCursor * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC · ${sessionOf(cursor)}` : covFor ? `Data ${new Date(covFor.first * 1000).toISOString().slice(0, 10)} → ${new Date(covFor.last * 1000).toISOString().slice(0, 10)}` : undefined}
        onUndo={() => (activePane === "pair" ? pairPane : mainPane).current?.undo()}
        onRedo={() => (activePane === "pair" ? pairPane : mainPane).current?.redo()}
      />

      <DataDialog open={dlg === "data"} onOpenChange={(o) => setDlg(o ? "data" : null)} cfg={cfg} coverage={coverage} health={health} onSynced={refreshCoverage} />
      <StatsDialog open={dlg === "stats"} onOpenChange={(o) => setDlg(o ? "stats" : null)} account={account} symbol={symbol} digits={info.digits} tzMin={tzMin} onLoadSession={loadSession} currentSession={session?.id} />
      <SettingsDialog open={dlg === "settings"} onOpenChange={(o) => setDlg(o ? "settings" : null)} settings={settings} setSettings={setSettings} cfg={cfg} />
      <ReplayStartDialog
        open={dlg === "replay"}
        onOpenChange={(o) => setDlg(o ? "replay" : null)}
        range={cfg.range}
        coverage={covFor}
        tzMin={tzMin}
        onStart={(t) => startReplay(t)}
        onPick={() => {
          const c = mainPane.current?.ctrl
          if (c) { c.pickMode = true; c.setTool("cursor") }
          setDlg(null)
        }}
        tfs={TF_ORDER}
      />
    </div>
  )
}
