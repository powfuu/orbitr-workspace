import { motion } from "framer-motion";
import { AlertTriangle, ArrowDown, ArrowUpRight, Bot, Check, ChevronRight, Copy, Search, Square, WrapText } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildInfo, buildUrl, logChunk, stages as loadStages, stopBuild, type JobRef as Job } from "../../features/jenkins/jenkins";
import { cleanLog, duration, errorExcerpt, isErrorLine, isWarnLine, markSkipped, type JenkinsBuild, type JenkinsStage } from "../../features/jenkins/jenkinsParse";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { smallButton } from "../jira/JiraBits";
import { STATE_LABEL, StateDot } from "./JenkinsBits";

const TONE: Record<string, string> = {
  success: "text-success bg-success/10 ring-success/30",
  failed: "text-error bg-error/10 ring-error/30",
  unstable: "text-warning bg-warning/10 ring-warning/30",
  running: "text-[#4c8ef7] bg-[#4c8ef7]/10 ring-[#4c8ef7]/30",
  aborted: "text-muted bg-surface ring-line",
  none: "text-muted bg-surface ring-line",
};

function useCopied() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(what), setTimeout(() => setCopied(null), 1400)));
  return { copied, copy };
}

/** One build: status, pipeline stages, the error (when it failed) and the full log — live while it runs. */
export function BuildPanel({ job, n, onDone }: { job: Job; n: number; onDone: () => void }) {
  const [info, setInfo] = useState<JenkinsBuild | null>(null);
  const [stages, setStages] = useState<JenkinsStage[]>([]);
  const [log, setLog] = useState("");
  const [jump, setJump] = useState<number | null>(null);

  useEffect(() => {
    let start = 0;
    let alive = true;
    let timer = 0;
    let wasRunning = false;
    const poll = async () => {
      try {
        const [b, st, chunk] = await Promise.all([buildInfo(job.segments, n), loadStages(job.segments, n), logChunk(job.segments, n, start)]);
        if (!alive) return;
        start = chunk.next;
        setInfo(b);
        setStages(st);
        if (chunk.text) setLog((l) => (l + cleanLog(chunk.text)).slice(-600_000));
        wasRunning ||= b.state === "running";
        if (b.state === "running" || chunk.more) timer = window.setTimeout(() => void poll(), 2000);
        else if (wasRunning) onDone();
      } catch {
        if (alive) timer = window.setTimeout(() => void poll(), 5000);
      }
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [job, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const staged = useMemo(() => markSkipped(stages), [stages]);
  const failedStage = staged.find((s) => s.state === "failed" && !s.skipped);
  const failed = info?.state === "failed" || info?.state === "unstable";
  const excerpt = useMemo(() => (failed ? errorExcerpt(log, failedStage?.name) : null), [failed, log, failedStage?.name]);

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex min-w-0 flex-col gap-6">
      {/* Status */}
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("inline-flex h-7 items-center gap-2 rounded-full px-3 font-mono text-[12px] font-semibold ring-1", TONE[info?.state ?? "none"])}>
          {info && <StateDot state={info.state} />} #{n} · {info ? STATE_LABEL[info.state] : "…"}
        </span>
        {info && (
          <span className="text-[12px] text-muted">
            {info.by && <>by <span className="text-fg-2">{info.by}</span> · </>}
            {info.at ? timeAgo(info.at) : ""}
            {info.durationMs ? ` · ${duration(info.durationMs)}` : info.state === "running" && info.at ? ` · ${duration(Date.now() - info.at)} so far` : ""}
          </span>
        )}
        <div className="ml-auto flex gap-1.5">
          {info?.state === "running" && (
            <button className={cn(smallButton, "text-error ring-error/40")} onClick={() => void confirmDialog({ title: `Stop #${n}`, message: "Abort this build in Jenkins?", okLabel: "Stop" }).then((ok) => void (ok && stopBuild(job.segments, n)))}>
              <Square size={11} /> Stop
            </button>
          )}
          <button className={smallButton} onClick={() => void openUrl(buildUrl(job.segments, n))}>Open in Jenkins <ArrowUpRight size={11} /></button>
        </div>
      </div>
      {info && Object.keys(info.params).length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(info.params).map(([k, v]) => (
            <span key={k} className="max-w-full truncate rounded-md bg-surface px-2.5 py-1 font-mono text-[11px] text-muted ring-1 ring-line-soft">{k} <span className="text-fg-2">{v || "—"}</span></span>
          ))}
        </div>
      )}

      {/* Pipeline */}
      {staged.length > 0 && (
        <div className="rounded-xl bg-bg-2 p-4 ring-1 ring-line-soft">
          <div className="flex flex-wrap items-center gap-y-2.5">
            {staged.map((s, i) => (
              <div key={i} className="flex items-center">
                {i > 0 && <ChevronRight size={12} className="mx-0.5 shrink-0 text-faint" />}
                <div
                  title={s.skipped ? `${s.name} — skipped` : `${s.name} — ${STATE_LABEL[s.state]}${s.durationMs ? ` in ${duration(s.durationMs)}` : ""}`}
                  className={cn("flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] ring-1", s.skipped ? "text-faint ring-line-soft opacity-60" : TONE[s.state])}
                >
                  {s.skipped ? <span className="size-2 rounded-full ring-1 ring-faint" /> : <StateDot state={s.state} />}
                  {s.name}
                  {!s.skipped && s.durationMs >= 1000 && <span className="opacity-60">{duration(s.durationMs)}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Error */}
      {failed && <ErrorCard job={job} n={n} stage={failedStage?.name} excerpt={excerpt} onJump={setJump} />}

      <LogView log={log} running={info?.state === "running"} jump={jump} />
    </motion.div>
  );
}

function ErrorCard({ job, n, stage, excerpt, onJump }: { job: Job; n: number; stage?: string; excerpt: ReturnType<typeof errorExcerpt>; onJump: (l: number) => void }) {
  const { copied, copy } = useCopied();
  const text = excerpt?.lines.join("\n") ?? "";
  const forAgent = `Jenkins build failed: ${job.fullName} #${n}${stage ? `, stage "${stage}"` : ""}\n${buildUrl(job.segments, n)}\n\nLog around the error:\n\`\`\`\n${text}\n\`\`\`\n\nFind the cause and fix it.`;
  return (
    <div className="overflow-hidden rounded-xl ring-1 ring-error/30">
      <div className="flex flex-wrap items-center gap-2 bg-error/10 px-5 py-3">
        <AlertTriangle size={14} className="text-error" />
        <span className="text-[12.5px] font-medium text-error">Failed{stage ? ` in ${stage}` : ""}</span>
        {excerpt && <button className="font-mono text-[11px] text-error/80 underline-offset-2 hover:underline" onClick={() => onJump(excerpt.line)}>line {excerpt.line}</button>}
        <div className="ml-auto flex gap-1.5">
          {excerpt && <button className={smallButton} onClick={() => copy("err", text)}>{copied === "err" ? <Check size={11} /> : <Copy size={11} />} Copy error</button>}
          <button className={smallButton} onClick={() => copy("agent", forAgent)}>{copied === "agent" ? <Check size={11} /> : <Bot size={11} />} Copy for agent</button>
        </div>
      </div>
      {excerpt ? (
        <pre className="selectable max-h-80 overflow-auto bg-bg px-5 py-4 font-mono text-[11.5px] leading-relaxed">
          {excerpt.lines.map((l, i) => (
            <div key={i} className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", isErrorLine(l) ? "text-error" : "text-fg-2")}>{l || " "}</div>
          ))}
        </pre>
      ) : (
        <div className="bg-bg px-4 py-3 text-[12px] text-muted">No explicit error line found — check the log below.</div>
      )}
    </div>
  );
}

function LogView({ log, running, jump }: { log: string; running: boolean; jump: number | null }) {
  const [q, setQ] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [wrap, setWrap] = useState(true);
  const { copied, copy } = useCopied();
  const ref = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => log.split("\n").map((t, i) => ({ t, n: i + 1 })), [log]);
  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    return lines.filter((l) => (!errorsOnly || isErrorLine(l.t) || isWarnLine(l.t)) && (!ql || l.t.toLowerCase().includes(ql)));
  }, [lines, q, errorsOnly]);
  const errors = useMemo(() => lines.filter((l) => isErrorLine(l.t)).length, [lines]);

  // Auto-scroll: stuck to the bottom by default; scrolling up switches to manual, scrolling back
  // to the very bottom switches auto-scroll on again.
  const [follow, setFollow] = useState(true);
  const onScroll = () => {
    const el = ref.current;
    if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  useEffect(() => {
    const el = ref.current;
    if (el && follow && jump == null) el.scrollTop = el.scrollHeight;
  }, [shown, follow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (jump == null) return;
    setQ("");
    setErrorsOnly(false);
    requestAnimationFrame(() => ref.current?.querySelector(`[data-n="${jump}"]`)?.scrollIntoView({ block: "center" }));
  }, [jump]);

  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-bg-2 ring-1 ring-line-soft">
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <span className="font-mono text-[11px] font-semibold text-fg-2">Console</span>
        <span className="font-mono text-[10.5px] text-faint">{lines.length} lines{errors ? ` · ${errors} errors` : ""}</span>
        <div className="ml-auto flex h-7 items-center gap-1.5 rounded-md bg-bg px-2 ring-1 ring-line">
          <Search size={11} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search log" className="w-36 bg-transparent font-mono text-[11px] text-fg outline-none placeholder:text-faint" />
        </div>
        <button className={cn(smallButton, errorsOnly && "bg-fg text-bg hover:bg-fg/85 hover:text-bg")} onClick={() => setErrorsOnly(!errorsOnly)}><AlertTriangle size={11} /> Errors</button>
        <button className={cn(smallButton, wrap && "text-fg")} onClick={() => setWrap(!wrap)} title="Wrap lines"><WrapText size={11} /></button>
        <button className={smallButton} onClick={() => copy("log", log)} title="Copy the whole log">{copied === "log" ? <Check size={11} /> : <Copy size={11} />}</button>
      </div>
      <div ref={ref} onScroll={onScroll} className="selectable max-h-[560px] min-h-40 overflow-auto py-2 font-mono text-[11.5px] leading-[1.6]">
        {shown.map((l) => (
          <div key={l.n} data-n={l.n} className={cn("flex gap-3 px-3", isErrorLine(l.t) ? "bg-error/10 text-error" : isWarnLine(l.t) ? "text-warning" : l.t.startsWith("[Pipeline]") ? "text-faint" : "text-fg-2", jump === l.n && "ring-1 ring-error/50")}>
            <span className="w-10 shrink-0 select-none text-right text-faint/70">{l.n}</span>
            <span className={wrap ? "min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre"}>{l.t || " "}</span>
          </div>
        ))}
        {!shown.length && <div className="px-4 py-6 text-center text-[12px] text-muted">{log ? "No lines match." : <span className="block space-y-2">{[90, 70, 80, 50].map((w) => <span key={w} className="block h-3 animate-pulse rounded bg-surface-2/70" style={{ width: `${w}%` }} />)}</span>}</div>}
        {running && <div className="px-3 pt-1 text-[11px] text-[#4c8ef7]"><span className="animate-pulse">● streaming…</span></div>}
      </div>
      {!follow && (
        <div className="flex justify-center border-t border-line-soft py-1.5">
          <button onClick={() => (setFollow(true), ref.current && (ref.current.scrollTop = ref.current.scrollHeight))} className="flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11px] text-muted ring-1 ring-line hover:text-fg">
            <ArrowDown size={11} /> Follow log
          </button>
        </div>
      )}
    </div>
  );
}
