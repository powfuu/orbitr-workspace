import { AlertTriangle, ArrowLeft, ArrowRight, Camera, Crosshair, Globe, Loader2, PanelBottomClose, PanelBottomOpen, RotateCw, Square, SquareCode, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { windowDragProps } from "../../hooks/useWindowDrag";
import { failed, problems, toUrl } from "../../features/web/model";
import { MAX_RECORDING_S, pickElement, startRecording, stopRecording, takeShot } from "../../features/web/webActions";
import { NO_LIVE, reload, setKeep, useWebLive, useWebPages, type DockTab, type WebPage } from "../../features/web/webStore";
import { web } from "../../services/web";
import { useWorkspaces } from "../../stores/workspaceStore";
import { isMac, isTauri, modKey } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { toast } from "../../stores/toastStore";
import type { ID } from "../../types";
import { IconButton } from "../ui/IconButton";
import { Select } from "../ui/Select";
import { MissingView } from "../workspace/ProjectView";
import { CapturesPanel } from "./CapturesPanel";
import { CaptureViewer } from "./CaptureViewer";
import { ConsolePanel } from "./ConsolePanel";
import { NativePage } from "./NativePage";
import { NetworkPanel } from "./NetworkPanel";
import { ProblemsPanel } from "./ProblemsPanel";
import { SessionPanel } from "./SessionPanel";
import { StatePanel } from "./StatePanel";

const SIZES = [
  { value: "", label: "Fill" },
  { value: "390x844", label: "iPhone", hint: "390 × 844" },
  { value: "360x800", label: "Android", hint: "360 × 800" },
  { value: "820x1180", label: "iPad", hint: "820 × 1180" },
  { value: "1280x800", label: "Laptop", hint: "1280 × 800" },
];
const DOCK: DockTab[] = ["session", "console", "problems", "network", "state", "captures"];

/** The web engine: a real browser with its debugger, recorder and store inspector around it. */
export function WebView({ id }: { id: ID }) {
  const page = useWebPages((s) => s.pages.find((p) => p.id === id));
  const live = useWebLive((s) => s.byId[id] ?? NO_LIVE);
  const viewing = useWebLive((s) => s.viewing);
  const { dock, dockOpen, dockHeight } = useWebPages();
  const area = useRef<HTMLDivElement>(null);
  if (!page) return <MissingView />;
  if (!isTauri) return <div className="p-8 text-[12.5px] text-muted">The browser needs the desktop app: npm run tauri dev.</div>;

  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const [y, h] = [e.clientY, dockHeight];
    const max = (area.current?.parentElement?.clientHeight ?? 800) - 180;
    const move = (ev: PointerEvent) => useWebPages.setState({ dockHeight: Math.max(120, Math.min(max, h + y - ev.clientY)) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex h-full flex-col">
      <Toolbar page={page} />
      <div ref={area} className="relative min-h-0 flex-1">
        {page.url ? <NativePage key={id} id={id} url={page.url} size={page.size} /> : <Start page={page} />}
        {viewing && <CaptureViewer item={viewing} projectId={page.projectId} />}
      </div>
      <div className="relative flex shrink-0 flex-col border-t border-line bg-bg" style={{ height: dockOpen ? dockHeight : 32 }}>
        {dockOpen && <div role="separator" aria-orientation="horizontal" aria-label="Resize the debugger" onPointerDown={drag} className="absolute inset-x-0 -top-px z-10 h-1.5 cursor-row-resize hover:bg-accent/40" />}
        <DockTabs live={live} dock={dock} open={dockOpen} />
        {dockOpen && (
          <div className="min-h-0 flex-1">
            {dock === "session" && <SessionPanel id={id} projectId={page.projectId} />}
            {dock === "console" && <ConsolePanel id={id} />}
            {dock === "problems" && <ProblemsPanel id={id} projectId={page.projectId} />}
            {dock === "network" && <NetworkPanel id={id} />}
            {dock === "state" && <StatePanel page={page} />}
            {dock === "captures" && <CapturesPanel projectId={page.projectId} />}
          </div>
        )}
      </div>
    </div>
  );
}

function DockTabs({ live, dock, open }: { live: typeof NO_LIVE; dock: DockTab; open: boolean }) {
  const found = useMemo(() => problems(live.log).length, [live.log]);
  const bad: Partial<Record<DockTab, number>> = { problems: found, network: live.log.net.filter(failed).length };
  return (
    <div role="tablist" aria-label="Debugger" className="flex h-8 shrink-0 items-center gap-1 border-b border-line-soft px-2">
      {DOCK.map((t) => (
        <button key={t} role="tab" aria-selected={open && dock === t} onClick={() => useWebPages.setState({ dock: t, dockOpen: !(open && dock === t) })} className={cn("flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-[11.5px] transition-colors", open && dock === t ? "bg-surface text-fg" : "text-muted hover:text-fg")}>
          {t}
          {bad[t] ? <span className="rounded-full bg-error/15 px-1.5 text-[10px] leading-4 text-error">{bad[t]}</span> : null}
        </button>
      ))}
      <span className="min-w-0 flex-1 truncate px-2 text-right font-mono text-[10.5px] text-faint">{live.frameworks.join(" · ")}</span>
      <IconButton icon={open ? PanelBottomClose : PanelBottomOpen} label={open ? "Hide debugger" : "Show debugger"} size="sm" side="top" onClick={() => useWebPages.setState({ dockOpen: !open })} />
    </div>
  );
}

function Toolbar({ page }: { page: WebPage }) {
  const { id } = page;
  const live = useWebLive((s) => s.byId[id] ?? NO_LIVE);
  const projects = useWorkspaces((s) => s.projects);
  const update = useWebPages((s) => s.update);
  const keep = useWebPages((s) => s.keep);
  const [text, setText] = useState(page.url);
  useEffect(() => setText(page.url), [page.url]);
  const act = (a: "back" | "forward" | "devtools") => void web.action(id, a).catch(() => undefined);
  const off = !page.url;
  const go = () => {
    const url = toUrl(text);
    if (!url) return toast({ kind: "error", title: "That isn't a web address", detail: "Try localhost:4200, or just 4200" });
    if (page.url) void web.open(id, url, { x: 0, y: 0, w: 1, h: 1, visible: false }).catch((e) => toast({ kind: "error", title: "Couldn't open it", detail: String(e) }));
    update(id, { url });
    (document.activeElement as HTMLElement | null)?.blur();
  };
  return (
    <div {...windowDragProps} className="@container flex h-12 shrink-0 items-center gap-1.5 border-b border-line-soft bg-bg px-3">
      <IconButton icon={ArrowLeft} label="Back" side="top" disabled={off} onClick={() => act("back")} />
      <IconButton icon={ArrowRight} label="Forward" side="top" disabled={off} onClick={() => act("forward")} />
      <IconButton icon={live.loading ? Loader2 : RotateCw} label="Reload" shortcut={`${modKey}R`} side="top" disabled={off} onClick={(e) => void reload(id, e.shiftKey)} />
      <label title={`Reload without losing your place: stores, services, route, forms and scroll come back, also when the dev server reloads after you save. ${isMac ? "⇧" : "Shift+"}reload starts clean.`} className="flex h-7 shrink-0 cursor-default items-center gap-1.5 px-1 font-mono text-[11px] text-fg-2">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="h-3 w-3 accent-current" /> keep state
      </label>
      <input
        value={text}
        data-web-url={id}
        autoFocus={off}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => { if (e.key === "Enter") go(); if (e.key === "Escape") setText(page.url); }}
        aria-label="Address"
        placeholder="localhost:4200 or any address"
        className="h-7 min-w-40 flex-1 rounded-md bg-bg-2 px-2.5 font-mono text-[12px] text-fg outline-none ring-1 ring-line-soft placeholder:text-faint focus:ring-fg/30"
      />
      <Select ariaLabel="Project of this page" className="hidden w-28 @3xl:flex" value={page.projectId ?? ""} onChange={(v) => update(id, { projectId: v || undefined })} options={[{ value: "", label: "No project" }, ...Object.values(projects).map((p) => ({ value: p.id, label: p.name }))]} />
      <Select ariaLabel="Screen size" className="hidden w-20 @xl:flex" value={page.size} onChange={(size) => update(id, { size })} options={SIZES} />
      <IconButton icon={Crosshair} label={live.picking ? "Cancel picking" : "Pick an element: captures it with its component and styles"} side="top" active={live.picking} disabled={off} onClick={() => void pickElement(id).then((item) => item && useWebLive.setState({ viewing: item }))} />
      <IconButton icon={SquareCode} label={isMac ? "Web Inspector" : "DevTools"} side="top" disabled={off} onClick={() => act("devtools")} />
      <IconButton icon={Camera} label="Screenshot (copied, with console and state)" side="top" disabled={off || !!live.busy} onClick={() => void takeShot(id)} />
      <RecordButton id={id} disabled={off} />
    </div>
  );
}

function RecordButton({ id, disabled }: { id: ID; disabled: boolean }) {
  const { recording, busy } = useWebLive((s) => s.byId[id] ?? NO_LIVE);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!recording) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() - recording.startedAt > (MAX_RECORDING_S - 1) * 1000) void stopRecording(id);
    }, 500);
    return () => window.clearInterval(t);
  }, [recording, id]);
  const s = recording ? Math.max(0, Math.floor((now - recording.startedAt) / 1000)) : 0;
  const base = "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-[11px] disabled:opacity-40";
  if (busy) return <span className={cn(base, "text-muted")}><Loader2 size={12} className="animate-spin" /> {busy}</span>;
  if (recording)
    return (
      <button onClick={() => void stopRecording(id)} title="Stop and save" className={cn(base, "bg-error/15 text-error hover:bg-error/25")}>
        <span className="h-2 w-2 animate-pulse rounded-full bg-error" /> {String(Math.floor(s / 60)).padStart(2, "0")}:{String(s % 60).padStart(2, "0")} <Square size={9} fill="currentColor" />
      </button>
    );
  return (
    <button onClick={() => void startRecording(id)} disabled={disabled} title="Record the page with its console, network and stores" className={cn(base, "text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg")}>
      <Video size={13} /> record
    </button>
  );
}

/** Empty tab: the web apps already running on this machine. */
function Start({ page }: { page: WebPage }) {
  const [servers, setServers] = useState<{ url: string; title: string }[] | null>(null);
  useEffect(() => {
    let on = true;
    const look = () => void web.devServers().then((s) => on && setServers(s), () => on && setServers([]));
    look();
    const t = window.setInterval(look, 4000);
    return () => { on = false; window.clearInterval(t); };
  }, []);
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-3 p-6">
      <div className="term-heading">running on this machine</div>
      {!servers && <div className="text-[12px] text-faint">Looking for dev servers…</div>}
      {servers?.length === 0 && (
        <div className="flex gap-2 rounded-lg border border-dashed border-line-soft p-3 text-[12px] leading-relaxed text-muted">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> No dev server answers yet. Start yours in a terminal (ng serve, npm run dev…) and it appears here, or type any address above.
        </div>
      )}
      {servers?.map((s) => (
        <button key={s.url} onClick={() => useWebPages.getState().update(page.id, { url: s.url, title: s.title })} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left ring-1 ring-line-soft hover:bg-surface">
          <Globe size={15} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg">{s.title || s.url}</span>
          <span className="font-mono text-[11px] text-faint">{s.url.replace("http://", "")}</span>
        </button>
      ))}
    </div>
  );
}
