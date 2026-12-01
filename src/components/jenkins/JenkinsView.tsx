import { ArrowUpRight, GitBranch, Loader2, Play, RefreshCw, Search, Square, WifiOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useRef, useState } from "react";
import { branchesOf, buildInfo, buildUrl, jobDetail, listJobs, logChunk, stages as loadStages, startBuild, stopBuild, useJenkins, waitForBuild, type Job, type JobDetail } from "../../features/jenkins/jenkins";
import { branchParam, duration, type JenkinsBuild, type JenkinsStage } from "../../features/jenkins/jenkinsParse";
import { useWorkspaces } from "../../stores/workspaceStore";
import { branchService } from "../../services/git";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { EmptyState, smallButton } from "../jira/JiraBits";
import { JenkinsConnect } from "./JenkinsConnect";
import { JenkinsIcon, STATE_LABEL, StateDot, VpnBadge } from "./JenkinsBits";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Jenkins tab: connect screen, or jobs on the left and the selected job (deploy, builds, live log) on the right. */
export function JenkinsView() {
  const me = useJenkins((s) => s.me);
  if (!isTauri) return <EmptyState icon={JenkinsIcon} title="Jenkins works in the desktop app">It needs the macOS Keychain to keep your token safe.</EmptyState>;
  return me ? <Connected /> : <JenkinsConnect />;
}

function Connected() {
  const { me, url, vpn } = useJenkins();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [sel, setSel] = useState<Job | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setError(null);
    listJobs().then(setJobs, (e) => setError(String(e)));
  }, [tick, vpn]);

  const shown = useMemo(() => (jobs ?? []).filter((j) => norm(j.fullName).includes(norm(filter))), [jobs, filter]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-3">
        <JenkinsIcon size={16} className="text-fg" />
        <div className="min-w-0">
          <div className="font-mono text-[13px] font-semibold text-fg">Jenkins</div>
          <div className="truncate text-[11px] text-muted">{me} · {url}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <VpnBadge />
          <button className={smallButton} onClick={() => setTick((t) => t + 1)} title="Reload jobs"><RefreshCw size={12} /></button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-line-soft">
          <div className="p-3">
            <div className="flex h-8 items-center gap-2 rounded-md bg-bg px-2.5 ring-1 ring-line">
              <Search size={12} className="text-faint" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter jobs" className="w-full bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint" />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {error ? (
              <EmptyState icon={WifiOff} tone="error" title="Can't load jobs" actions={<button className={smallButton} onClick={() => setTick((t) => t + 1)}>Retry</button>}>
                {error.replace(/^Error:\s*/, "")}
              </EmptyState>
            ) : !jobs ? (
              <div className="grid place-items-center py-10 text-muted"><Loader2 size={16} className="animate-spin" /></div>
            ) : (
              shown.map((j) => (
                <button key={j.fullName} onClick={() => setSel(j)} className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left", sel?.fullName === j.fullName ? "bg-fg text-bg" : "text-fg-2 hover:bg-surface")}>
                  <StateDot state={j.state} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{j.fullName}</span>
                  {j.kind === "multibranch" && <GitBranch size={11} className="shrink-0 opacity-60" />}
                </button>
              ))
            )}
            {jobs && !shown.length && !error && <div className="px-3 py-6 text-center text-[12px] text-muted">No jobs match.</div>}
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto">
          {sel ? <JobPanel key={sel.fullName} job={sel} /> : <EmptyState icon={JenkinsIcon} title="Pick a job">Choose the job you deploy with. Parameters, recent builds and live logs show here.</EmptyState>}
        </main>
      </div>
    </div>
  );
}

/** Local branches of the project whose name appears in the job's name (current first). */
function useProjectBranches(jobName: string) {
  const projects = useWorkspaces((s) => s.projects);
  const [branches, setBranches] = useState<string[]>([]);
  useEffect(() => {
    const p = Object.values(projects).find((x) => norm(x.name) && norm(jobName).includes(norm(x.name)));
    if (!p) return setBranches([]);
    branchService.list(p.path).then((bs) => setBranches([...bs].sort((a, b) => Number(b.current) - Number(a.current)).map((b) => b.name)), () => setBranches([]));
  }, [projects, jobName]);
  return branches;
}

function JobPanel({ job }: { job: Job }) {
  const [branches, setBranches] = useState<Job[] | null>(null);
  const [target, setTarget] = useState<Job | null>(job.kind === "multibranch" ? null : job);
  useEffect(() => {
    if (job.kind === "multibranch") branchesOf(job).then(setBranches, () => setBranches([]));
  }, [job]);

  return (
    <div className="p-5">
      <div className="mb-4 flex items-center gap-2">
        <h2 className="truncate font-mono text-[15px] font-semibold text-fg">{job.fullName}</h2>
        <button className={cn(smallButton, "ml-auto")} onClick={() => void openUrl(buildUrl(job.segments))}>Open in Jenkins <ArrowUpRight size={11} /></button>
      </div>
      {job.kind === "multibranch" && (
        <div className="mb-5">
          <div className="mb-2 font-mono text-[11px] text-muted">Branches</div>
          <div className="flex flex-wrap gap-1.5">
            {!branches && <Loader2 size={14} className="animate-spin text-muted" />}
            {branches?.map((b) => (
              <button key={b.fullName} onClick={() => setTarget(b)} className={cn("flex h-7 items-center gap-1.5 rounded-md px-2.5 font-mono text-[11.5px] ring-1", target?.fullName === b.fullName ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}>
                <StateDot state={b.state} /> {b.name}
              </button>
            ))}
            {branches?.length === 0 && <span className="text-[12px] text-muted">No branches.</span>}
          </div>
        </div>
      )}
      {target && <Deploy key={target.fullName} job={target} label={job.kind === "multibranch" ? target.name : job.fullName} />}
    </div>
  );
}

function Deploy({ job, label }: { job: Job; label: string }) {
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [build, setBuild] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const branches = useProjectBranches(job.fullName);

  useEffect(() => {
    jobDetail(job.segments).then((d) => {
      setDetail(d);
      setValues((v) => (Object.keys(v).length ? v : Object.fromEntries(d.params.map((p) => [p.name, p.value]))));
      setBuild((b) => b ?? d.builds[0]?.number ?? null);
    }, (e) => setError(String(e)));
  }, [job, tick]);

  // Prefill the branch parameter with your current branch once both are known.
  const bp = detail ? branchParam(detail.params) : undefined;
  useEffect(() => {
    if (bp && branches[0] && bp.type === "string") setValues((v) => ({ ...v, [bp.name]: branches[0]! }));
  }, [bp?.name, branches[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  const deploy = async () => {
    const shownParams = detail?.params.map((p) => `${p.name} = ${p.type === "password" ? "•••" : values[p.name] ?? ""}`).join("\n");
    if (!(await confirmDialog({ title: `Deploy ${label}`, message: shownParams ? `Start a build with:\n${shownParams}` : "Start a build now?", okLabel: "Deploy", danger: false }))) return;
    setBusy("Queued…");
    setError(null);
    const signal = { stop: false };
    try {
      const id = await startBuild(job.segments, detail?.params.length ? values : null);
      const n = id ? await waitForBuild(id, (why) => setBusy(why || "Waiting in queue…"), signal) : null;
      if (n) setBuild(n);
      setTick((t) => t + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  if (!detail && !error) return <div className="py-8 text-muted"><Loader2 size={16} className="animate-spin" /></div>;
  return (
    <div className="space-y-5">
      {detail && !!detail.params.length && (
        <div className="grid gap-3 rounded-xl bg-bg-2 p-4 ring-1 ring-line-soft sm:grid-cols-2">
          {detail.params.map((p) => (
            <label key={p.name} className="block">
              <div className="mb-1 font-mono text-[11px] text-muted" title={p.description}>{p.name}</div>
              {p.type === "choice" ? (
                <select value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} className="h-8 w-full rounded-md bg-bg px-2 font-mono text-[12px] text-fg ring-1 ring-line outline-none">
                  {p.choices.map((c) => <option key={c}>{c}</option>)}
                </select>
              ) : p.type === "boolean" ? (
                <input type="checkbox" checked={values[p.name] === "true"} onChange={(e) => setValues({ ...values, [p.name]: String(e.target.checked) })} className="size-4 accent-fg" />
              ) : (
                <>
                  <input
                    type={p.type === "password" ? "password" : "text"}
                    list={p === bp ? `br-${job.fullName}` : undefined}
                    value={values[p.name] ?? ""}
                    onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                    className="h-8 w-full rounded-md bg-bg px-2.5 font-mono text-[12px] text-fg ring-1 ring-line outline-none focus:ring-fg/40"
                  />
                  {p === bp && <datalist id={`br-${job.fullName}`}>{branches.map((b) => <option key={b} value={b} />)}</datalist>}
                </>
              )}
            </label>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button disabled={!!busy || !detail?.buildable} onClick={() => void deploy()} className="flex h-9 items-center gap-2 rounded-lg bg-fg px-4 text-[13px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {busy ? "Starting…" : "Deploy"}
        </button>
        {busy && <span className="truncate text-[12px] text-muted">{busy}</span>}
        {detail && !detail.buildable && <span className="text-[12px] text-muted">This job is disabled in Jenkins.</span>}
      </div>
      {error && <div className="rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}

      {detail && (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <div>
            <div className="mb-2 font-mono text-[11px] text-muted">Recent builds</div>
            <div className="space-y-0.5">
              {detail.builds.map((b) => (
                <button key={b.number} onClick={() => setBuild(b.number)} className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left", build === b.number ? "bg-surface-2 text-fg" : "text-fg-2 hover:bg-surface")}>
                  <StateDot state={b.state} />
                  <span className="font-mono text-[12px]">#{b.number}</span>
                  <span className="ml-auto truncate text-[11px] text-faint">{b.at ? timeAgo(b.at) : ""}</span>
                </button>
              ))}
              {!detail.builds.length && <div className="text-[12px] text-muted">No builds yet.</div>}
            </div>
          </div>
          {build != null && <BuildPanel key={build} job={job} n={build} onDone={() => setTick((t) => t + 1)} />}
        </div>
      )}
    </div>
  );
}

/** One build: status, stages and the log, refreshed every 2 s while it runs. */
function BuildPanel({ job, n, onDone }: { job: Job; n: number; onDone: () => void }) {
  const [info, setInfo] = useState<JenkinsBuild | null>(null);
  const [stages, setStages] = useState<JenkinsStage[]>([]);
  const [log, setLog] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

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
        if (chunk.text) setLog((l) => (l + chunk.text).slice(-400_000));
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

  useEffect(() => {
    const el = logRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [log]);

  return (
    <div className="min-w-0 rounded-xl bg-bg-2 ring-1 ring-line-soft">
      <div className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
        {info && <StateDot state={info.state} />}
        <span className="font-mono text-[12.5px] font-semibold text-fg">#{n}</span>
        {info && <span className="text-[12px] text-muted">{STATE_LABEL[info.state]}{info.by ? ` · ${info.by}` : ""}{info.durationMs ? ` · ${duration(info.durationMs)}` : ""}</span>}
        <div className="ml-auto flex gap-1.5">
          {info?.state === "running" && (
            <button className={cn(smallButton, "text-error ring-error/40")} onClick={() => void confirmDialog({ title: `Stop #${n}`, message: "Abort this build in Jenkins?", okLabel: "Stop" }).then((ok) => void (ok && stopBuild(job.segments, n)))}>
              <Square size={11} /> Stop
            </button>
          )}
          <button className={smallButton} onClick={() => void openUrl(buildUrl(job.segments, n))}><ArrowUpRight size={11} /></button>
        </div>
      </div>
      {!!stages.length && (
        <div className="flex flex-wrap gap-1.5 border-b border-line-soft px-4 py-2.5">
          {stages.map((s, i) => (
            <span key={i} className="flex items-center gap-1.5 rounded-md bg-bg px-2 py-1 font-mono text-[11px] text-fg-2 ring-1 ring-line-soft">
              <StateDot state={s.state} /> {s.name}
              {s.durationMs > 0 && <span className="text-faint">{duration(s.durationMs)}</span>}
            </span>
          ))}
        </div>
      )}
      <pre ref={logRef} className="selectable max-h-[460px] overflow-auto whitespace-pre-wrap break-all px-4 py-3 font-mono text-[11.5px] leading-relaxed text-fg-2">{log || "…"}</pre>
    </div>
  );
}
