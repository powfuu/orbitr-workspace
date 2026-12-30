import { cn } from "../../lib/cn";

export function Chips<T extends string>({ options, value, onChange, count }: { options: readonly T[]; value: T; onChange: (v: T) => void; count?: (v: T) => number | undefined }) {
  return (
    <div className="flex min-w-0 items-center gap-0.5 overflow-hidden">
      {options.map((o) => {
        const n = count?.(o);
        return (
          <button key={o} aria-pressed={value === o} onClick={() => onChange(o)} className={cn("h-5 shrink-0 rounded px-1.5 font-mono text-[10.5px]", value === o ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>
            {o}{n ? <span className="ml-1 text-faint">{n}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function FilterInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.key === "Escape" && onChange("")}
      aria-label="Filter"
      placeholder="filter"
      className="h-6 w-36 min-w-0 rounded bg-bg px-2 font-mono text-[11px] text-fg outline-none ring-1 ring-line-soft placeholder:text-faint focus:ring-fg/30"
    />
  );
}
