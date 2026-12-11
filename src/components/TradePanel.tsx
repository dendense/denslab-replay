import { useState } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { Bar, SymbolInfo } from "@/lib/api"
import * as broker from "@/replay/broker"
import { fmtMoney, fmtPrice, fmtTime } from "@/lib/time"
import { cn } from "@/lib/utils"

export function TradePanel(p: {
  symbol: string
  info: SymbolInfo
  spec: broker.SymbolSpec
  account: broker.AccountState
  bar: Bar | null
  riskPct: number
  onPlace: (a: broker.PlaceArgs) => void
  onClose: (id: string) => void
  onCloseAll: () => void
  onModify: (id: string, patch: { sl?: number | null; tp?: number | null }) => void
  mode: "live" | "replay"
  /** Live only: start the paper account over. */
  onReset?: () => void
}) {
  const [type, setType] = useState<broker.OrderType>("market")
  const [lots, setLots] = useState("0.10")
  const [price, setPrice] = useState("")
  const [sl, setSl] = useState("")
  const [tp, setTp] = useState("")
  const [sizing, setSizing] = useState<"lots" | "risk">("risk")
  const [risk, setRisk] = useState(String(p.riskPct))
  const [tab, setTab] = useState<"open" | "history">("open")

  const d = p.info.digits
  const pt = 10 ** -d
  const bid = p.bar?.close ?? 0
  const spread = (p.spec.spreadPoints ?? p.bar?.spread ?? 0) * pt
  const ask = bid + spread
  const float = broker.floating(p.account, p.bar, p.spec)
  const equity = p.account.balance + float
  const open = p.account.positions.filter((x) => x.status === "open" || x.status === "pending")
  const closed = p.account.positions.filter((x) => x.status === "closed" || x.status === "cancelled").reverse()
  const st = broker.stats(p.account)

  const num = (s: string) => (s.trim() === "" ? null : Number(s))
  const lotsFor = (side: broker.Side) => {
    if (sizing === "lots") return Number(lots) || 0.01
    const slv = num(sl)
    const entry = type === "market" ? (side === "buy" ? ask : bid) : num(price) ?? bid
    if (slv == null) return 0
    return broker.lotsForRisk((p.account.balance * Number(risk)) / 100, entry, slv, p.spec)
  }
  const submit = (side: broker.Side) => {
    const l = lotsFor(side)
    if (!l) return window.alert("Risk sizing needs a stop loss price.")
    if (type !== "market" && num(price) == null) return window.alert("Set the order price.")
    const slv = num(sl)
    const tpv = num(tp)
    const ref = type === "market" ? (side === "buy" ? ask : bid) : num(price)!
    if (slv != null && (side === "buy" ? slv >= ref : slv <= ref)) return window.alert("Stop loss is on the wrong side of the entry.")
    if (tpv != null && (side === "buy" ? tpv <= ref : tpv >= ref)) return window.alert("Take profit is on the wrong side of the entry.")
    if (type === "limit" && (side === "buy" ? ref >= ask : ref <= bid)) return window.alert("A buy limit goes below the price, a sell limit above it.")
    if (type === "stop" && (side === "buy" ? ref <= ask : ref >= bid)) return window.alert("A buy stop goes above the price, a sell stop below it.")
    p.onPlace({ side, type, lots: l, price: type === "market" ? undefined : ref, sl: slv, tp: tpv })
  }

  const f = (v: number) => fmtPrice(v, d)
  return (
    <aside className="flex w-[300px] shrink-0 flex-col overflow-y-auto border-l border-border bg-card" aria-label={p.mode === "live" ? "Paper trading" : "Simulated trading"}>
      <section className="grid grid-cols-2 gap-x-3 gap-y-1 border-b border-border p-3 text-[12px]">
        <Stat k="Balance" v={fmtMoney(p.account.balance)} />
        <Stat k="Equity" v={fmtMoney(equity)} tone={float > 0 ? "up" : float < 0 ? "down" : undefined} />
        <Stat k="Floating" v={fmtMoney(float)} tone={float > 0 ? "up" : float < 0 ? "down" : undefined} />
        <Stat k="Net" v={fmtMoney(p.account.balance - p.account.startBalance)} tone={p.account.balance >= p.account.startBalance ? "up" : "down"} />
        <Stat k="Trades" v={`${st.trades} · ${(st.winRate * 100).toFixed(0)}% win`} />
        <Stat k="Avg R" v={st.avgR == null ? "–" : st.avgR.toFixed(2)} />
      </section>

      <section className="flex flex-col gap-3 border-b border-border p-3">
        <Tabs value={type} onValueChange={(v) => setType(v as broker.OrderType)}>
          <TabsList className="w-full">
            <TabsTrigger value="market" className="flex-1">Market</TabsTrigger>
            <TabsTrigger value="limit" className="flex-1">Limit</TabsTrigger>
            <TabsTrigger value="stop" className="flex-1">Stop</TabsTrigger>
          </TabsList>
        </Tabs>
        {type !== "market" && (
          <Field label="Price">
            <Input className="num h-8" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={f(bid)} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Stop loss">
            <Input className="num h-8" inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="price" />
          </Field>
          <Field label="Take profit">
            <Input className="num h-8" inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="price" />
          </Field>
        </div>
        <div className="flex items-end gap-2">
          <Field label={
            <span className="flex gap-1">
              <button className={cn("hover:text-foreground", sizing === "risk" && "text-foreground")} onClick={() => setSizing("risk")}>Risk %</button>/
              <button className={cn("hover:text-foreground", sizing === "lots" && "text-foreground")} onClick={() => setSizing("lots")}>Lots</button>
            </span>
          }>
            {sizing === "risk" ? (
              <Input className="num h-8" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} />
            ) : (
              <Input className="num h-8" inputMode="decimal" value={lots} onChange={(e) => setLots(e.target.value)} />
            )}
          </Field>
          <div className="num pb-1.5 text-[11px] text-muted-foreground">
            {sizing === "risk" ? `${lotsFor("buy").toFixed(2)} lot` : `${fmtMoney((p.account.balance * Number(risk)) / 100)}`}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button className="h-11 flex-col gap-0 rounded-xl bg-[#19a3a4] text-[#031414] hover:bg-[#19a3a4]/90" onClick={() => submit("buy")} disabled={!p.bar}>
            <span className="text-[11px] font-semibold uppercase tracking-wider">Buy {type !== "market" && type}</span>
            <span className="num text-[13px]">{f(ask)}</span>
          </Button>
          <Button variant="highlight" className="h-11 flex-col gap-0 rounded-xl" onClick={() => submit("sell")} disabled={!p.bar}>
            <span className="text-[11px] font-semibold uppercase tracking-wider">Sell {type !== "market" && type}</span>
            <span className="num text-[13px]">{f(bid)}</span>
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">
          {p.mode === "live" ? "Paper trading on live MT5 prices, saved per symbol." : "Simulated fills on replay bars."} Spread {Math.round(spread / pt)} pts. Drag SL/TP lines on the chart to move them.
          {p.onReset && (
            <button onClick={p.onReset} className="ml-1 font-semibold text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Reset account
            </button>
          )}
        </p>
      </section>

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-1 border-b border-border px-3 py-2">
          <button className={cn("chip", tab === "open" && "text-foreground")} data-active={tab === "open"} onClick={() => setTab("open")}>Open {open.length}</button>
          <button className={cn("chip", tab === "history" && "text-foreground")} data-active={tab === "history"} onClick={() => setTab("history")}>History {closed.length}</button>
          {tab === "open" && open.length > 1 && (
            <button className="ml-auto text-[11px] font-semibold text-muted-foreground hover:text-destructive" onClick={p.onCloseAll}>Close all</button>
          )}
        </div>
        <ul className="flex flex-col divide-y divide-border">
          {(tab === "open" ? open : closed).map((x) => {
            const live = x.status === "open" && p.bar ? broker.pnlOf(x, x.side === "buy" ? bid : ask, p.spec) : null
            const pnl = x.pnl ?? live
            return (
              <li key={x.id} className="flex items-start gap-2 px-3 py-2 text-[12px]">
                <span className={cn("mt-0.5 rounded px-1 text-[10px] font-bold uppercase", x.side === "buy" ? "bg-soft text-soft-foreground" : "bg-highlight text-highlight-foreground")}>{x.side}</span>
                <div className="num min-w-0 flex-1 leading-tight">
                  <div className="text-foreground">
                    {x.lots} @ {f(x.entry)} {x.status === "pending" && <span className="text-muted-foreground">{x.type}</span>}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    SL {x.sl != null ? f(x.sl) : "–"} · TP {x.tp != null ? f(x.tp) : "–"}
                  </div>
                  {x.closeTime && <div className="text-[11px] text-muted-foreground">{x.reason ?? x.status} {fmtTime(x.closeTime)}</div>}
                </div>
                <div className="num text-right">
                  {pnl != null && <div className={pnl >= 0 ? "text-[#24ab7e]" : "text-destructive"}>{fmtMoney(pnl)}</div>}
                  {x.riskUsd && x.pnl != null && <div className="text-[11px] text-muted-foreground">{(x.pnl / x.riskUsd).toFixed(2)}R</div>}
                </div>
                {(x.status === "open" || x.status === "pending") && (
                  <div className="flex flex-col gap-0.5">
                    <button className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => p.onClose(x.id)} aria-label={`Close #${x.id}`}>
                      <X className="size-3.5" />
                    </button>
                    {x.sl == null && (
                      <button className="rounded px-1 text-[10px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => p.onModify(x.id, { sl: +(x.entry * (x.side === "buy" ? 0.997 : 1.003)).toFixed(d) })} title="Add a stop loss, then drag it on the chart">+SL</button>
                    )}
                    {x.tp == null && (
                      <button className="rounded px-1 text-[10px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => p.onModify(x.id, { tp: +(x.entry * (x.side === "buy" ? 1.006 : 0.994)).toFixed(d) })} title="Add a take profit, then drag it on the chart">+TP</button>
                    )}
                    {x.status === "open" && x.sl != null && x.sl !== x.entry && (
                      <button className="rounded px-1 text-[10px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => p.onModify(x.id, { sl: x.entry })} title="Move stop to break even">BE</button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
          {(tab === "open" ? open : closed).length === 0 && (
            <li className="px-3 py-6 text-center text-[12px] text-muted-foreground">{tab === "open" ? "No open positions" : "No closed trades yet"}</li>
          )}
        </ul>
      </section>
    </aside>
  )
}

function Stat(p: { k: string; v: string; tone?: "up" | "down" }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{p.k}</span>
      <span className={cn("num text-[13px] text-foreground", p.tone === "up" && "text-[#24ab7e]", p.tone === "down" && "text-destructive")}>{p.v}</span>
    </div>
  )
}

function Field(p: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <Label className="text-[11px] font-semibold text-muted-foreground">{p.label}</Label>
      {p.children}
    </div>
  )
}
