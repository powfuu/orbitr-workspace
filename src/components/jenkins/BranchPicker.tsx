import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, GitBranch, History, Laptop, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";

export interface BranchGroup {
  label: string;
  icon: "recent" | "local" | "remote";
  items: string[];
}
const ICON = { recent: History, local: Laptop, remote: GitBranch };

/** Branch combobox: searchable, grouped (recent deploys / local / remote), keyboard friendly; free text allowed. */
export function BranchPicker({ value, onChange, groups, current }: { value: string; onChange: (v: string) => void; groups: BranchGroup[]; current?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    const seen = new Set<string>();
    return groups
      .map((g) => ({ ...g, items: g.items.filter((b) => !seen.has(b) && (seen.add(b), !ql || b.toLowerCase().includes(ql))) }))
      .filter((g) => g.items.length);
  }, [groups, q]);
  const flat = useMemo(() => shown.flatMap((g) => g.items), [shown]);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setHi(0);
    requestAnimationFrame(() => input.current?.focus());
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = (b: string) => {
    onChange(b);
    setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn("flex h-9 w-full items-center gap-2 rounded-md bg-bg px-2.5 text-left font-mono text-[12.5px] ring-1 hover:ring-fg/30", open ? "ring-fg/40" : "ring-line")}
      >
        <GitBranch size={13} className="shrink-0 text-muted" />
        <span className={cn("min-w-0 flex-1 truncate", value ? "text-fg" : "text-faint")}>{value || "Choose a branch"}</span>
        {value && value === current && <span className="rounded bg-fg px-1.5 py-px text-[9.5px] font-semibold text-bg">CURRENT</span>}
        <ChevronDown size={13} className={cn("shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 min-w-72 overflow-hidden rounded-lg bg-bg-2 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.6)] ring-1 ring-line"
          >
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
              <Search size={12} className="text-faint" />
              <input
                ref={input}
                value={q}
                onChange={(e) => (setQ(e.target.value), setHi(0))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, flat.length - 1)));
                  else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
                  else if (e.key === "Enter") (e.preventDefault(), pick(flat[hi] ?? q.trim()));
                  else if (e.key === "Escape") (e.stopPropagation(), setOpen(false));
                }}
                placeholder="Search branches or type one"
                className="w-full bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint"
              />
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {shown.map((g) => {
                const Icon = ICON[g.icon];
                return (
                  <div key={g.label}>
                    <div className="flex items-center gap-1.5 px-3 pb-1 pt-2 font-mono text-[10px] lowercase text-faint"><Icon size={10} /> {g.label}</div>
                    {g.items.map((b) => {
                      const i = flat.indexOf(b);
                      return (
                        <button
                          key={b}
                          type="button"
                          onMouseEnter={() => setHi(i)}
                          onClick={() => pick(b)}
                          className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-[12px]", i === hi ? "bg-fg text-bg" : "text-fg-2")}
                        >
                          <span className="min-w-0 flex-1 truncate">{b}</span>
                          {b === current && <span className={cn("text-[9.5px] font-semibold", i === hi ? "text-bg/70" : "text-faint")}>CURRENT</span>}
                          {b === value && <Check size={12} />}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              {!flat.length && (
                <button type="button" disabled={!q.trim()} onClick={() => pick(q.trim())} className="w-full px-3 py-3 text-left text-[12px] text-muted hover:text-fg">
                  {q.trim() ? <>Use <span className="font-mono text-fg">{q.trim()}</span></> : "No branches found."}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
