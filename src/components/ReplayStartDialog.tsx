import { useState } from "react"
import { MousePointerClick, Shuffle, Play } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Tf } from "@/lib/api"

const PRESETS = [
  { l: "Asia open", h: 0 },
  { l: "London open", h: 7 },
  { l: "New York open", h: 13 },
  { l: "NY 09:30 (cash)", h: 14.5 },
]

export function ReplayStartDialog(p: {
  open: boolean
  onOpenChange: (o: boolean) => void
  range: { from: string; to: string }
  coverage: { first: number; last: number } | null
  tzMin: number
  onStart: (t: number) => void
  onPick: () => void
  tfs: Tf[]
}) {
  const [date, setDate] = useState("2024-03-05")
  const [time, setTime] = useState("07:00")
  const min = p.coverage ? new Date(Math.max(p.coverage.first * 1000, Date.parse(p.range.from))).toISOString().slice(0, 10) : p.range.from
  const max = p.coverage ? new Date(p.coverage.last * 1000).toISOString().slice(0, 10) : p.range.to

  const start = (d = date, t = time) => {
    const ts = Date.parse(`${d}T${t}:00Z`) / 1000 - p.tzMin * 60
    if (Number.isFinite(ts)) p.onStart(ts)
  }
  const random = () => {
    const a = Date.parse(min) / 1000
    const b = Date.parse(max) / 1000 - 7 * 86400
    let t = a + Math.random() * (b - a)
    const dow = new Date(t * 1000).getUTCDay()
    if (dow === 0) t += 86400
    if (dow === 6) t += 2 * 86400
    const d = new Date(t * 1000).toISOString().slice(0, 10)
    setDate(d)
    start(d, time)
  }

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Start replay</DialogTitle>
          <DialogDescription>
            Pick the moment to go back to. Everything after it is hidden until you step forward. Data available {min} → {max}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rd">Date</Label>
            <Input id="rd" type="date" className="num [color-scheme:dark]" min={min} max={max} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rt">Time ({p.tzMin === 0 ? "UTC" : "chart time zone"})</Label>
            <Input id="rt" type="time" className="num [color-scheme:dark]" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((x) => {
            const hh = String(Math.floor(x.h)).padStart(2, "0")
            const mm = x.h % 1 ? "30" : "00"
            return (
              <button key={x.l} onClick={() => setTime(`${hh}:${mm}`)} className="chip bg-surface" data-active={time === `${hh}:${mm}`}>
                {x.l} <span className="num opacity-60">{hh}:{mm}Z</span>
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => start()}>
            <Play /> Start
          </Button>
          <Button variant="outline" onClick={p.onPick}>
            <MousePointerClick /> Pick bar on chart
          </Button>
          <Button variant="ghost" onClick={random}>
            <Shuffle /> Random day
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
