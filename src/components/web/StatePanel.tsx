import { Eye, GitCompareArrows, RefreshCw, Save, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { diff, flatten, type Change, type PageState } from "../../features/web/model";
import { capture, restoreState } from "../../features/web/webActions";
import { NO_LIVE, readState, useWebLive, useWebPages, type WebPage } from "../../features/web/webStore";
import { captures } from "../../services/web";
import { toast } from "../../stores/toastStore";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { smallButton } from "../jira/JiraBits";
import { GitButton } from "../git/ui";
import { JsonTree } from "./JsonTree";

const show = (v: unknown) => { const s = v === undefined ? "–" : JSON.stringify(v); return s.length > 90 ? `${s.slice(0, 90)}…` : s; };

/** App stores and browser storage: look inside, save them, compare, and put them back later. */
export function StatePanel({ page }: { page: WebPage }) {
  const { id, watch } = page;
  const items = useWebLive((s) => s.items);
  const live = useWebLive((s) => s.byId[id] ?? NO_LIVE);
  const [state, setState] = useState<PageState | null>(null);
  const [error, setError] = useState(false);
  const [sel, setSel] = useState("");
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [compare, setCompare] = useState<{ title: string; changes: Change[] } | null>(null);
  const read = useCallback(() => readState(id).then((s) => (setState(s), setError(false)), () => setError(true)), [id]);
  useEffect(() => {
    if (!live.loading) void read();
    const t = window.setInterval(() => void read(), 2000);
    return () => window.clearInterval(t);
  }, [read, live.loading, watch]);

  const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };
  const saved = useMemo(() => items.filter((i) => i.stores !== undefined && host(i.url) === host(page.url)), [items, page.url]);
  const groups = state
    ? [
        ...state.stores.map((s) => ({ key: s.id, label: s.name, kind: s.kind, value: s.state, note: s.restorable ? "" : "read-only" })),
        ...([["localStorage", state.local], ["sessionStorage", state.session], ["cookies", state.cookies]] as const).filter(([, v]) => Object.keys(v).length).map(([k, v]) => ({ key: k, label: k, kind: "Browser", value: k === "cookies" ? v : (flatten(state) as Record<string, unknown>)[k], note: "" })),
      ]
    : [];
  const current = groups.find((g) => g.key === sel) ?? groups[0];

  const save = async () => {
    try {
      await capture(id, "state", { title: name.trim() || undefined });
      setName("");
      toast({ kind: "success", title: "State saved", detail: "Restore it here whenever you need it" });
    } catch (e) {
      toast({ kind: "error", title: "Couldn't save the state", detail: String(e instanceof Error ? e.message : e) });
    }
  };
  const openDiff = async (item: string, title: string) => {
    try {
      const [old, now] = await Promise.all([captures.text(item, "state.json").then((t) => JSON.parse(t) as PageState), readState(id)]);
      setCompare({ title, changes: diff(flatten(old), flatten(now)) });
    } catch (e) {
      toast({ kind: "error", title: "Couldn't compare", detail: String(e) });
    }
  };
  const addPath = () => {
    const p = path.trim().replace(/^window\./, "");
    if (p && !watch.includes(p)) useWebPages.getState().update(id, { watch: [...watch, p] });
    setPath("");
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-56 shrink-0 flex-col border-r border-line-soft">
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {!groups.length && <div className="p-2 text-[11.5px] leading-relaxed text-faint">{error ? "The page isn't answering yet." : "No stores or storage found. Add the name of a global variable below, e.g. store."}</div>}
          {groups.map((g) => (
            <div key={g.key} className="group flex items-center">
              <button onClick={() => (setSel(g.key), setCompare(null))} className={cn("flex h-6 min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-[11.5px]", current?.key === g.key && !compare ? "bg-surface text-fg" : "text-fg-2 hover:bg-surface/60")}>
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="shrink-0 text-[10px] text-faint">{g.kind}</span>
              </button>
              {g.kind === "Watched" && <button aria-label={`Stop watching ${g.label}`} onClick={() => useWebPages.getState().update(id, { watch: watch.filter((w) => w !== g.label) })} className="px-1 text-faint hover:text-error"><X size={11} /></button>}
            </div>
          ))}
        </div>
        <label className="flex h-8 shrink-0 items-center gap-2 border-t border-line-soft px-3 text-faint">
          <Eye size={11} />
          <input value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPath()} aria-label="Watch a global variable" placeholder="watch a variable: app.store" className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-fg outline-none placeholder:text-faint" />
        </label>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto p-3 font-mono text-[11.5px]">
        {compare ? (
          <>
            <div className="mb-2 flex items-center gap-2"><span className="term-heading flex-1 truncate">{compare.title} → now · {compare.changes.length} change{compare.changes.length === 1 ? "" : "s"}</span><button className="text-muted hover:text-fg" onClick={() => setCompare(null)}>close</button></div>
            {!compare.changes.length && <div className="text-faint">Identical.</div>}
            {compare.changes.map((c) => (
              <div key={c.path} className="selectable border-b border-line-soft/60 py-1 [overflow-wrap:anywhere]">
                <div className="text-fg-2">{c.path}</div>
                <span className="text-error">{show(c.before)}</span> <span className="text-faint">→</span> <span className="text-success">{show(c.after)}</span>
              </div>
            ))}
          </>
        ) : current ? (
          <>
            <div className="mb-1 flex items-center gap-2">
              <span className="term-heading flex-1 truncate">{current.label}{current.note && ` · ${current.note}`}</span>
              <button className="text-muted hover:text-fg" onClick={() => void navigator.clipboard.writeText(JSON.stringify(current.value, null, 2)).then(() => toast({ kind: "success", title: "JSON copied" }))}>copy JSON</button>
              <button aria-label="Refresh" className="text-muted hover:text-fg" onClick={() => void read()}><RefreshCw size={11} /></button>
            </div>
            <JsonTree key={current.key} value={current.value} open />
          </>
        ) : null}
      </div>

      <div className="flex w-64 shrink-0 flex-col border-l border-line-soft">
        <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line-soft px-2">
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} aria-label="Name of the saved state" placeholder="cart with 3 items" className="h-7 min-w-0 flex-1 rounded-md bg-bg px-2 text-[11px] text-fg outline-none ring-1 ring-line-soft placeholder:text-faint focus:ring-fg/30" />
          <button className={smallButton} onClick={() => void save()} disabled={!state}><Save size={11} /> save</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!saved.length && <div className="p-3 text-[11.5px] leading-relaxed text-faint">Save the app as it is now — stores, storage, cookies and route — and come back to it in one click.</div>}
          {saved.map((s) => (
            <div key={s.id} className="border-b border-line-soft px-3 py-2">
              <div className="truncate text-[11.5px] text-fg" title={s.url}>{s.title}</div>
              <div className="mb-1.5 text-[10.5px] text-faint">{timeAgo(s.at)} · {s.stores} stores{s.kind !== "state" && ` · from ${s.kind === "shot" ? "a screenshot" : "a recording"}`}</div>
              <div className="flex gap-1.5">
                <GitButton onClick={() => void restoreState(id, s.id)} disabled={live.busy === "restoring"}><Undo2 size={11} /> restore</GitButton>
                <GitButton onClick={() => void openDiff(s.id, s.title)}><GitCompareArrows size={11} /> compare</GitButton>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
