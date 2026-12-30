import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/cn";

const tone = (v: unknown) => (typeof v === "string" ? "text-success" : typeof v === "number" ? "text-warning" : typeof v === "boolean" ? "text-warning" : "text-faint");
const preview = (v: unknown): string => {
  if (Array.isArray(v)) return `Array(${v.length})`;
  const keys = Object.keys(v as object);
  return `{${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}}`;
};
const PAGE = 100;

/** Expandable JSON value. */
export function JsonTree({ value, name, open: initial = false, depth = 0 }: { value: unknown; name?: string; open?: boolean; depth?: number }) {
  const [open, setOpen] = useState(initial);
  const [limit, setLimit] = useState(PAGE);
  const label = name !== undefined && <span className="shrink-0 text-fg-2">{name}: </span>;
  if (value === null || typeof value !== "object")
    return (
      <div className="flex min-w-0 gap-1 pl-[15px] leading-5">
        {label}
        <span className={cn("selectable min-w-0 [overflow-wrap:anywhere]", tone(value))}>{typeof value === "string" ? JSON.stringify(value) : String(value)}</span>
      </div>
    );
  const entries = Object.entries(value);
  return (
    <div className="min-w-0">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex max-w-full items-center gap-1 text-left leading-5 hover:text-fg">
        <ChevronRight size={11} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
        {label}
        <span className="truncate text-muted">{preview(value)}</span>
      </button>
      {open && (
        <div className="ml-[5px] border-l border-line-soft pl-2">
          {entries.slice(0, limit).map(([k, v]) => <JsonTree key={k} name={k} value={v} depth={depth + 1} />)}
          {entries.length > limit && <button onClick={() => setLimit(limit + PAGE * 5)} className="pl-[15px] text-muted hover:text-fg">{entries.length - limit} more…</button>}
        </div>
      )}
    </div>
  );
}
