import { Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { bytes, failed, type NetEntry } from "../../features/web/model";
import { NO_LIVE, live, patchLive, useWebLive } from "../../features/web/webStore";
import { cn } from "../../lib/cn";
import type { ID } from "../../types";
import { IconButton } from "../ui/IconButton";
import { Chips, FilterInput } from "./bits";
import { JsonTree } from "./JsonTree";

const KINDS = ["api", "failed", "ws", "files", "all"] as const;
const isApi = (n: NetEntry) => n.type === "fetch" || n.type === "xhr";
const match: Record<(typeof KINDS)[number], (n: NetEntry) => boolean> = { api: isApi, failed, ws: (n) => n.type === "ws", files: (n) => !isApi(n) && n.type !== "ws", all: () => true };
const short = (u: string) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };

export function NetworkPanel({ id }: { id: ID }) {
  const net = useWebLive((s) => (s.byId[id] ?? NO_LIVE).log.net);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("api");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const shown = useMemo(() => net.filter((n) => match[kind](n) && n.url.toLowerCase().includes(q.trim().toLowerCase())).reverse(), [net, kind, q]);
  const open = net.find((n) => n.id === sel);
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line-soft px-3">
        <Chips options={KINDS} value={kind} onChange={setKind} count={(k) => net.filter(match[k]).length} />
        <span className="flex-1" />
        <FilterInput value={q} onChange={setQ} />
        <IconButton icon={Trash2} label="Clear network" size="sm" side="top" onClick={() => patchLive(id, { log: { ...live(id).log, net: [] } })} />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto font-mono text-[11.5px]">
          {!shown.length && <div className="p-4 text-faint">No requests here yet.</div>}
          {shown.map((n) => (
            <button key={n.id} onClick={() => setSel(n.id === sel ? null : n.id)} className={cn("flex w-full items-center gap-3 border-b border-line-soft/60 px-3 py-1 text-left hover:bg-surface/60", n.id === sel && "bg-surface")}>
              <span className={cn("w-9 shrink-0", failed(n) ? "text-error" : n.status ? "text-success" : "text-faint")}>{n.aborted ? "stop" : n.status || (n.ok === false ? "fail" : n.ok ? "ok" : "…")}</span>
              <span className="w-12 shrink-0 text-muted">{n.method}</span>
              <span className={cn("min-w-0 flex-1 truncate", failed(n) ? "text-error" : "text-fg-2")} title={n.url}>{short(n.url)}</span>
              {!open && <span className="w-16 shrink-0 text-right text-faint">{bytes(n.size)}</span>}
              <span className="w-16 shrink-0 text-right text-faint">{n.ms === undefined ? "" : `${n.ms} ms`}</span>
            </button>
          ))}
        </div>
        {open && <Detail n={open} onClose={() => setSel(null)} />}
      </div>
    </div>
  );
}

function Detail({ n, onClose }: { n: NetEntry; onClose: () => void }) {
  return (
    <div className="w-1/2 min-w-0 overflow-y-auto border-l border-line-soft bg-bg p-3 font-mono text-[11.5px]">
      <div className="mb-2 flex items-start gap-2">
        <span className="selectable min-w-0 flex-1 text-fg [overflow-wrap:anywhere]">{n.method} {n.url}</span>
        <IconButton icon={X} label="Close" size="sm" onClick={onClose} side="left" />
      </div>
      {(n.err || n.statusText) && <div className={cn("mb-2", failed(n) ? "text-error" : "text-muted")}>{n.status || ""} {n.err ?? n.statusText}</div>}
      <Part title="response" value={n.resBody} />
      <Part title="request body" value={n.reqBody} />
      <Part title="response headers" value={n.resHeaders} />
      <Part title="request headers" value={n.reqHeaders} />
      <Part title="started by" value={n.stack} />
    </div>
  );
}

function Part({ title, value }: { title: string; value?: string | Record<string, string> }) {
  if (!value || (typeof value === "object" && !Object.keys(value).length)) return null;
  let json: unknown = typeof value === "object" ? value : undefined;
  if (typeof value === "string" && /^\s*[[{]/.test(value)) try { json = JSON.parse(value); } catch { /* shown as text */ }
  return (
    <section className="mb-3">
      <div className="term-heading mb-1">{title}</div>
      {json !== undefined ? <JsonTree value={json} open /> : <pre className="selectable whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]">{value as string}</pre>}
    </section>
  );
}
