import { Copy, Flag, Video } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { clock } from "../../features/web/model";
import { timeline } from "../../features/web/report";
import { copyPiece, savePiece, sendToAgent, type PieceOptions } from "../../features/web/webActions";
import { NO_LIVE, patchLive, setReplay, useWebLive, useWebPages } from "../../features/web/webStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import type { ID } from "../../types";
import { smallButton } from "../jira/JiraBits";
import { LOOK } from "./CapturesPanel";
import { MARK, rowTone } from "./CaptureViewer";
import { SendMenu } from "./SendMenu";

const MAX_ROWS = 800;

/** Everything that has happened in the page. Choose a piece (or all of it) and hand it to an agent. */
export function SessionPanel({ id, projectId }: { id: ID; projectId?: ID }) {
  const { log, piece, filmedFrom } = useWebLive((s) => s.byId[id] ?? NO_LIVE);
  const replay = useWebPages((s) => s.replay);
  const [with_, setWith] = useState({ console: true, network: true, stores: true, video: true });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const anchor = useRef<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const rows = useMemo(() => timeline(log), [log]);
  const shown = rows.slice(-MAX_ROWS);
  const zero = rows[0]?.t ?? 0;
  const from = piece?.from ?? 0;
  const to = piece?.to ?? Infinity;
  const inside = rows.filter((r) => r.t >= from && r.t <= to);
  const bad = inside.filter((r) => r.bad).length;
  const opts: PieceOptions = { ...with_, video: with_.video && !!filmedFrom && to > filmedFrom, note: note.trim() || undefined };

  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [rows]);

  const choose = (a: number, b: number) => patchLive(id, { piece: { from: Math.min(a, b), to: Math.max(a, b) } });
  const loaded = log.logs.findLast((l) => l.level === "divider")?.t;
  const quick = [
    { label: "all", on: !piece, pick: () => patchLive(id, { piece: undefined }) },
    { label: "since load", on: piece?.to === undefined && piece?.from === loaded, pick: () => loaded && patchLive(id, { piece: { from: loaded } }) },
    { label: "last minute", on: false, pick: () => patchLive(id, { piece: { from: Date.now() - 60_000 } }) },
  ];
  const send = async (agent: ID) => {
    setBusy(true);
    try {
      await sendToAgent(await savePiece(id, opts), agent, opts.note ?? LOOK, false);
      setNote("");
    } catch (e) {
      toast({ kind: "error", title: "Couldn't send the session", detail: String(e instanceof Error ? e.message : e) });
    } finally {
      setBusy(false);
    }
  };
  const chip = (on: boolean) => cn("h-5 shrink-0 rounded px-1.5 font-mono text-[10.5px]", on ? "bg-surface-2 text-fg" : "text-muted hover:text-fg");

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line-soft px-3">
        {quick.map((q) => <button key={q.label} aria-pressed={q.on} onClick={q.pick} className={chip(q.on)}>{q.label}</button>)}
        <button onClick={() => patchLive(id, { piece: { from: Date.now() } })} title="Start here: go through the flow, and only that is sent" className={cn(chip(false), "flex items-center gap-1")}><Flag size={10} /> start here</button>
        <span className="min-w-0 flex-1 truncate px-2 text-right font-mono text-[10.5px] text-faint">drag over the lines to choose a piece</span>
        <button role="switch" aria-checked={replay} onClick={() => setReplay(!replay)} title="Films the page all the time and keeps the last 5 minutes, so a piece you choose afterwards also has video" className={cn(chip(replay), "flex items-center gap-1")}>
          <Video size={11} className={replay ? "text-error" : undefined} /> keep video {replay ? "on" : "off"}
        </button>
      </div>
      <div
        ref={box}
        onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24; }}
        onPointerLeave={() => { anchor.current = null; }}
        onPointerUp={() => { anchor.current = null; }}
        className="min-h-0 flex-1 select-none overflow-y-auto font-mono text-[11px]"
      >
        {!rows.length && <div className="p-4 text-faint">Use the page: every click, log line and request lines up here.</div>}
        {rows.length > shown.length && <div className="px-3 py-1 text-faint">{rows.length - shown.length} earlier lines, included in "all"</div>}
        {shown.map((r, i) => {
          const on = r.t >= from && r.t <= to;
          return (
            <button
              key={i}
              aria-pressed={!!piece && on}
              onPointerDown={(e) => {
                if (e.shiftKey && piece) return choose(piece.from, r.t);
                anchor.current = r.t;
                choose(r.t, r.t);
              }}
              onPointerEnter={() => anchor.current !== null && choose(anchor.current, r.t)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                choose(e.shiftKey && piece ? piece.from : r.t, r.t);
              }}
              className={cn("flex w-full gap-2 border-b border-line-soft/60 px-3 py-1 text-left", rowTone(r), piece && (on ? "bg-surface" : "opacity-40"))}
            >
              <span className="w-12 shrink-0 text-faint">{clock(r.t - zero)}</span>
              <span className="w-3 shrink-0 text-center">{MARK[r.icon]}</span>
              <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{r.text}</span>
            </button>
          );
        })}
      </div>
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-t border-line-soft px-3">
        <span className="shrink-0 font-mono text-[10.5px] text-faint">{inside.length} events{bad ? <span className="text-error"> · {bad} bad</span> : null}</span>
        {(["console", "network", "stores", "video"] as const).map((k) => {
          const off = k === "video" && !filmedFrom;
          return (
            <label key={k} title={off ? "Turn on “keep video” first" : undefined} className={cn("flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-fg-2", off && "opacity-40")}>
              <input type="checkbox" disabled={off} checked={with_[k] && !off} onChange={(e) => setWith({ ...with_, [k]: e.target.checked })} className="h-3 w-3 accent-current" /> {k}
            </label>
          );
        })}
        <input value={note} onChange={(e) => setNote(e.target.value)} aria-label="Message for the agent" placeholder="what should the agent do? (optional)" className="h-7 min-w-0 flex-1 rounded-md bg-bg-2 px-2 text-[11px] text-fg outline-none ring-1 ring-line-soft placeholder:text-faint focus:ring-fg/30" />
        <button className={cn(smallButton, "shrink-0")} disabled={!inside.length} onClick={() => void copyPiece(id, opts)}><Copy size={12} /> copy</button>
        <SendMenu label={busy ? "sending…" : "send"} disabled={busy || !inside.length} projectId={projectId} onPick={(a) => void send(a)} className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-fg px-2.5 font-mono text-[11px] text-bg hover:bg-fg/85" />
      </div>
    </div>
  );
}
