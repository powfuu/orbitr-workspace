import { AnimatePresence, motion } from "framer-motion";
import { Loader2, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { workspaceMembers } from "../../../features/bitbucket/bitbucket";
import type { BbUser } from "../../../features/bitbucket/bitbucketParse";
import { cn } from "../../../lib/cn";
import { Avatar } from "./PrBits";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "Add reviewer" with a search box over the workspace's members (suggested people first). */
export function ReviewerAdder({ workspace, selected, suggested, onAdd }: { workspace: string; selected: BbUser[]; suggested: BbUser[]; onAdd: (u: BbUser) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [all, setAll] = useState<BbUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setHi(0);
    if (!all) workspaceMembers(workspace).then(setAll, (e) => (setError(String(e)), setAll([])));
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const taken = new Set(selected.map((u) => u.uuid));
    const seen = new Set<string>();
    const pool = [...suggested, ...(all ?? [])].filter((u) => !taken.has(u.uuid) && !seen.has(u.uuid) && (seen.add(u.uuid), true));
    const f = fold(q.trim());
    return (f ? pool.filter((u) => fold(u.name).includes(f)) : pool).slice(0, 60);
  }, [all, suggested, selected, q]);

  const pick = (u: BbUser) => {
    onAdd(u);
    setQ("");
    setHi(0);
  };

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] text-muted ring-1 ring-line hover:text-fg">
        <Plus size={12} /> Add reviewer
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="absolute left-0 top-[calc(100%+6px)] z-30 w-80 overflow-hidden rounded-lg bg-bg-2 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.6)] ring-1 ring-line"
          >
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2.5">
              <Search size={13} className="text-faint" />
              <input
                autoFocus
                value={q}
                onChange={(e) => (setQ(e.target.value), setHi(0))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, list.length - 1)));
                  else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
                  else if (e.key === "Enter" && list[hi]) (e.preventDefault(), pick(list[hi]!));
                  else if (e.key === "Escape") (e.stopPropagation(), setOpen(false));
                }}
                placeholder="Search people…"
                className="w-full bg-transparent text-[12.5px] text-fg outline-none placeholder:text-faint"
              />
              {!all && <Loader2 size={12} className="animate-spin text-faint" />}
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {list.map((u, i) => (
                <button key={u.uuid} onMouseEnter={() => setHi(i)} onClick={() => pick(u)} className={cn("flex w-full items-center gap-2.5 px-3 py-2 text-left text-[12.5px]", i === hi ? "bg-fg text-bg" : "text-fg-2")}>
                  <Avatar user={u} size={22} /> <span className="min-w-0 truncate">{u.name}</span>
                </button>
              ))}
              {all && !list.length && <div className="px-3 py-4 text-center text-[12px] text-muted">{error ? "Couldn't load people (needs the read:workspace scope)." : "No one found."}</div>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
