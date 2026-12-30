import { Copy, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { clock } from "../../features/web/model";
import type { TimelineRow } from "../../features/web/report";
import { sendToAgent } from "../../features/web/webActions";
import { useWebLive } from "../../features/web/webStore";
import { captures } from "../../services/web";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import type { ID } from "../../types";
import { smallButton } from "../jira/JiraBits";
import { IconButton } from "../ui/IconButton";
import { Chips } from "./bits";
import { LOOK } from "./CapturesPanel";
import { SendMenu } from "./SendMenu";

const SHOW = ["all", "problems", "actions", "network", "console"] as const;
const keep: Record<(typeof SHOW)[number], (r: TimelineRow) => boolean> = { all: () => true, problems: (r) => !!r.bad, actions: (r) => r.icon === "act", network: (r) => r.icon === "net", console: (r) => r.icon === "log" || r.icon === "warn" || r.icon === "error" };
export const MARK = { act: "›", error: "✗", warn: "!", log: "·", net: "⇄" };
export const rowTone = (r: TimelineRow) => (r.bad ? "text-error" : r.icon === "warn" ? "text-warning" : r.icon === "act" ? "text-fg" : "text-muted");

/** Plays a recording next to everything that happened in it; click a line to jump there. */
export function CaptureViewer({ item, projectId }: { item: string; projectId?: ID }) {
  const meta = useWebLive((s) => s.items.find((i) => i.id === item));
  const kind = meta?.kind;
  const [media, setMedia] = useState<string | null>(null);
  const [rows, setRows] = useState<TimelineRow[]>([]);
  const [show, setShow] = useState<(typeof SHOW)[number]>("all");
  const [now, setNow] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const file = kind === "recording" ? "video.mp4" : "screenshot.png";

  useEffect(() => {
    if (!kind) return;
    let url = "";
    let on = true;
    setMedia(null);
    void captures.text(item, "timeline.json").then((t) => on && setRows(JSON.parse(t) as TimelineRow[]), () => setRows([]));
    if (kind !== "state")
      void captures.read(item, file).then((b) => {
        if (!on) return;
        url = URL.createObjectURL(new Blob([b], { type: kind === "recording" ? "video/mp4" : "image/png" }));
        setMedia(url);
      }, (e) => toast({ kind: "error", title: "Couldn't open the capture", detail: String(e) }));
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item, kind, file]);

  const shown = useMemo(() => rows.filter(keep[show]), [rows, show]);
  const current = kind === "recording" ? shown.findLastIndex((r) => r.t <= now) : -1;
  useEffect(() => {
    list.current?.querySelector(`[data-row="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const close = () => useWebLive.setState({ viewing: null });
  if (!meta) return null;
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-bg-2">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-soft bg-bg px-4">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg">{meta.title}</span>
        {kind !== "state" && <button className={smallButton} onClick={() => void captures.copy(item, file).then(() => toast({ kind: "success", title: kind === "recording" ? "Video copied" : "Image copied", detail: "Paste it in Slack, Jira, Finder…" }), (e) => toast({ kind: "error", title: "Couldn't copy", detail: String(e) }))}><Copy size={12} /> copy</button>}
        <SendMenu label="send to agent" projectId={projectId ?? meta.projectId} onPick={(a) => void sendToAgent(item, a, LOOK, false)} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-2.5 font-mono text-[11px] text-bg hover:bg-fg/85" />
        <IconButton icon={X} label="Back to the page" onClick={close} side="left" />
      </div>
      <div className="flex min-h-0 flex-1">
        {kind !== "state" && (
          <div className="flex min-w-0 flex-[3] items-center justify-center p-3">
            {media && (kind === "recording"
              ? <video ref={video} src={media} controls playsInline onTimeUpdate={(e) => setNow(e.currentTarget.currentTime * 1000)} className="max-h-full max-w-full rounded-md ring-1 ring-line" />
              : <img src={media} alt={`Screenshot of ${meta.title}`} className="max-h-full max-w-full rounded-md object-contain ring-1 ring-line" />)}
          </div>
        )}
        <div className="flex min-w-0 flex-[2] flex-col border-l border-line-soft bg-bg">
          <div className="flex h-8 shrink-0 items-center border-b border-line-soft px-2"><Chips options={SHOW} value={show} onChange={setShow} count={(k) => rows.filter(keep[k]).length} /></div>
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto font-mono text-[11px]">
            {!shown.length && <div className="p-4 text-faint">Nothing was logged.</div>}
            {shown.map((r, i) => (
              <button
                key={i}
                data-row={i}
                onClick={() => { if (video.current) video.current.currentTime = Math.max(0, r.t / 1000); }}
                className={cn("flex w-full gap-2 border-b border-line-soft/60 px-3 py-1 text-left", rowTone(r), i === current ? "bg-surface" : "hover:bg-surface/50")}
              >
                <span className="shrink-0 text-faint">{clock(r.t)}</span>
                <span className="w-3 shrink-0 text-center">{MARK[r.icon]}</span>
                <span className="line-clamp-3 min-w-0 [overflow-wrap:anywhere]">{r.text}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
