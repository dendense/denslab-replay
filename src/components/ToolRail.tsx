import {
  MousePointer2,
  TrendingUp,
  MoveUpRight,
  MoveHorizontal,
  Minus,
  ArrowRightFromLine,
  SeparatorVertical,
  Square,
  AlignVerticalSpaceAround,
  ArrowUpFromLine,
  ArrowDownFromLine,
  Type,
  Ruler,
  Magnet,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
} from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ToolId } from "@/chart/drawings"

const TOOLS: { id: ToolId; label: string; key?: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "cursor", label: "Cursor", key: "Esc", icon: MousePointer2 },
  { id: "trend", label: "Trend line", key: "T", icon: TrendingUp },
  { id: "ray", label: "Ray", icon: MoveUpRight },
  { id: "extended", label: "Extended line", icon: MoveHorizontal },
  { id: "hline", label: "Horizontal line", key: "H", icon: Minus },
  { id: "hray", label: "Horizontal ray", icon: ArrowRightFromLine },
  { id: "vline", label: "Vertical line", key: "V", icon: SeparatorVertical },
  { id: "rect", label: "Rectangle", key: "R", icon: Square },
  { id: "fib", label: "Fib retracement", key: "F", icon: AlignVerticalSpaceAround },
  { id: "long", label: "Long position", key: "L", icon: ArrowUpFromLine },
  { id: "short", label: "Short position", key: "S", icon: ArrowDownFromLine },
  { id: "text", label: "Text", icon: Type },
  { id: "measure", label: "Measure", key: "M", icon: Ruler },
]

export const TOOL_KEYS: Record<string, ToolId> = Object.fromEntries(TOOLS.filter((t) => t.key && t.key.length === 1).map((t) => [t.key!.toLowerCase(), t.id]))

function RailButton(p: { label: string; hint?: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button className="rail-btn" data-active={p.active} onClick={p.onClick} aria-label={p.label} aria-pressed={p.active}>
          {p.children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">
        {p.label}
        {p.hint && <span className="ml-2 opacity-60">{p.hint}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

export function ToolRail(p: {
  tool: ToolId
  setTool: (t: ToolId) => void
  magnet: boolean
  setMagnet: (v: boolean) => void
  locked: boolean
  setLocked: (v: boolean) => void
  hidden: boolean
  setHidden: (v: boolean) => void
  onClear: () => void
}) {
  return (
    <nav className="flex w-12 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-border bg-card py-2" aria-label="Drawing tools">
      {TOOLS.map((t, i) => (
        <div key={t.id} className={i === 1 || i === 7 || i === 11 ? "mt-1.5 border-t border-border pt-1.5" : ""}>
          <RailButton label={t.label} hint={t.key} active={p.tool === t.id} onClick={() => p.setTool(t.id)}>
            <t.icon className="size-[18px]" />
          </RailButton>
        </div>
      ))}
      <div className="mt-1.5 flex flex-col gap-0.5 border-t border-border pt-1.5">
        <RailButton label="Magnet: snap to OHLC" active={p.magnet} onClick={() => p.setMagnet(!p.magnet)}>
          <Magnet className="size-[18px]" />
        </RailButton>
        <RailButton label={p.locked ? "Unlock drawings" : "Lock drawings"} active={p.locked} onClick={() => p.setLocked(!p.locked)}>
          {p.locked ? <Lock className="size-[18px]" /> : <Unlock className="size-[18px]" />}
        </RailButton>
        <RailButton label={p.hidden ? "Show drawings" : "Hide drawings"} active={p.hidden} onClick={() => p.setHidden(!p.hidden)}>
          {p.hidden ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
        </RailButton>
        <RailButton label="Remove all drawings" onClick={p.onClear}>
          <Trash2 className="size-[18px]" />
        </RailButton>
      </div>
    </nav>
  )
}
