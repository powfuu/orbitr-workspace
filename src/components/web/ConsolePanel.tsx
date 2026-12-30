import { ChevronRight, Eye, Trash2 } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { emptyLog, type LogEntry } from "../../features/web/model";
import { NO_LIVE, patchLive, runInPage, useWebLive, useWebPages } from "../../features/web/webStore";
import { cn } from "../../lib/cn";
import type { ID } from "../../types";
import { IconButton } from "../ui/IconButton";
import { Chips, FilterInput } from "./bits";
import { JsonTree } from "./JsonTree";

const LEVELS = ["all", "error", "warn", "info", "log", "debug"] as const;
const tone: Partial<Record<LogEntry["level"], string>> = { error: "bg-error/[0.07] text-error", warn: "bg-warning/[0.07] text-warning", debug: "text-faint", input: "text-muted", result: "text-fg" };
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });

export function ConsolePanel({ id }: { id: ID }) {
  const logs = useWebLive((s) => (s.byId[id] ?? NO_LIVE).log.logs);
  const [level, setLevel] = useState<(typeof LEVELS)[number]>("all");
  const [q, setQ] = useState("");
  const [code, setCode] = useState("");
  const history = useRef<string[]>([]);
  const cursor = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return logs.filter((l) => (level === "all" || l.level === level || l.level === "input" || l.level === "result" || l.level === "divider") && (!t || l.args.some((a) => a.s.toLowerCase().includes(t)))).slice(-600);
  }, [logs, level, q]);
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown]);
  const count = (l: string) => (l === "all" ? undefined : logs.filter((x) => x.level === l).length);
  const run = () => {
    const c = code.trim();
    if (!c) return;
    history.current.push(c);
    cursor.current = history.current.length;
    stick.current = true;
    setCode("");
    void runInPage(id, c);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line-soft px-3">
        <Chips options={LEVELS} value={level} onChange={setLevel} count={count} />
        <span className="flex-1" />
        <FilterInput value={q} onChange={setQ} />
        <IconButton icon={Trash2} label="Clear console" size="sm" side="top" onClick={() => patchLive(id, { log: { ...(useWebLive.getState().byId[id]?.log ?? emptyLog()), logs: [] } })} />
      </div>
      <div
        ref={box}
        onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24; }}
        className="min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px]"
      >
        {!shown.length && <div className="p-4 text-faint">{logs.length ? "Nothing matches." : "Console output of the page appears here. Run code in it below."}</div>}
        {shown.map((l, i) => <Row key={l.n} l={l} expr={shown[i - 1]?.level === "input" ? shown[i - 1]!.args[0]!.s : undefined} id={id} />)}
      </div>
      <label className="flex h-8 shrink-0 items-center gap-2 border-t border-line-soft px-3">
        <span className="font-mono text-[12px] text-success">❯</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") run();
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            cursor.current = Math.max(0, Math.min(history.current.length, cursor.current + (e.key === "ArrowUp" ? -1 : 1)));
            setCode(history.current[cursor.current] ?? "");
          }}
          aria-label="Run JavaScript in the page"
          placeholder="run in the page, e.g. store.getState()"
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint"
        />
      </label>
    </div>
  );
}

function Row({ l, expr, id }: { l: LogEntry; expr?: string; id: ID }) {
  const [open, setOpen] = useState(false);
  if (l.level === "divider") return <div className="truncate border-b border-line-soft bg-bg px-3 py-0.5 text-[10.5px] text-faint">── {l.args[0]?.s}</div>;
  // "store.getState()" and "app.store" can both be watched: the State panel reads the object itself.
  const path = l.level === "result" ? /^(?:window\.)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*?)(?:\.getState\(\)|\(\))?$/.exec(expr?.trim() ?? "")?.[1] : undefined;
  return (
    <div className={cn("group flex gap-2 border-b border-line-soft/60 px-3 py-1", l.level === "result" && l.kind ? "text-error" : (tone[l.level] ?? "text-fg-2"))}>
      <span className="w-3 shrink-0 text-center text-faint">{l.level === "input" ? "❯" : l.level === "result" ? "‹" : ""}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap gap-x-2">
          {l.args.map((a, i) => (a.j !== undefined && a.j !== null ? <JsonTree key={i} value={a.j} /> : <span key={i} className="selectable min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.s}</span>))}
          {!l.args.length && <span className="text-faint">(empty)</span>}
        </div>
        {l.stack && (
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-0.5 flex items-center gap-1 text-[10.5px] text-faint hover:text-fg-2">
            <ChevronRight size={10} className={cn("transition-transform", open && "rotate-90")} /> stack
          </button>
        )}
        {open && <pre className="selectable whitespace-pre-wrap pl-3 text-[10.5px] text-muted [overflow-wrap:anywhere]">{l.stack}</pre>}
      </div>
      {path && typeof l.args[0]?.j === "object" && (
        <button
          title={`Keep ${path} in the State panel, so it can be saved and restored`}
          onClick={() => {
            const page = useWebPages.getState().pages.find((p) => p.id === id);
            if (page && !page.watch.includes(path)) useWebPages.getState().update(id, { watch: [...page.watch, path] });
            useWebPages.setState({ dock: "state" });
          }}
          className="flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted ring-1 ring-line hover:text-fg"
        >
          <Eye size={10} /> watch
        </button>
      )}
      <span className="shrink-0 text-[10px] leading-5 text-faint opacity-0 group-hover:opacity-100">{time(l.t)}</span>
    </div>
  );
}
