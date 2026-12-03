import { ArrowUpRight, Folder, GitBranch, Loader2, Play, RefreshCw, Search, WifiOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import { branchesOf, buildUrl, jobDetail, listJobs, startBuild, useJenkins, waitForBuild, type Job, type JobDetail } from "../../features/jenkins/jenkins";
import { branchParam, duration } from "../../features/jenkins/jenkinsParse";
import { useWorkspaces } from "../../stores/workspaceStore";
import { branchService, gitMore, remoteService } from "../../services/git";
import { BranchPicker, type BranchGroup } from "./BranchPicker";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { EmptyState, smallButton } from "../jira/JiraBits";
import { JenkinsConnect } from "./JenkinsConnect";
import { JenkinsIcon, STATE_LABEL, StateDot, VpnBadge } from "./JenkinsBits";
import { BuildPanel } from "./JenkinsBuild";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const leaf = (j: Job) => j.segments[j.segments.length - 1] ?? j.name;
const folder = (j: Job) => j.segments.slice(0, -1).join(" / ");

/** Jenkins tab: connect screen, or jobs on the left and the selected job (deploy, builds, live log) on the right. */
export function JenkinsView() {
  const me = useJenkins((s) => s.me);
  if (!isTauri) return <EmptyState icon={JenkinsIcon} title="Jenkins works in the desktop app">It needs the macOS Keychain to keep your token safe.</EmptyState>;
  return me ? <Connected /> : <JenkinsConnect />;
}

function Connected() {
  const { me, url, vpn, focusJob } = useJenkins();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [sel, setSel] = useState<Job | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setError(null);
    listJobs().then(setJobs, (e) => setError(String(e)));
  }, [tick, vpn]);

  // ⌘K → "Jenkins: <job>" lands here.
  useEffect(() => {
    if (!focusJob || !jobs) return;
    const j = jobs.find((x) => x.fullName === focusJob);
    if (j) setSel(j);
    useJenkins.setState({ focusJob: null });
  }, [focusJob, jobs]);

  const shown = useMemo(() => (jobs ?? []).filter((j) => norm(j.fullName).includes(norm(filter))), [jobs, filter]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-3">
        <JenkinsIcon size={18} />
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
        <aside className="flex w-64 shrink-0 flex-col border-r border-line-soft">
          <div className="p-3">
            <div className="flex h-8 items-center gap-2 rounded-md bg-bg px-2.5 ring-1 ring-line focus-within:ring-fg/40">
              <Search size={12} className="text-faint" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={jobs ? `Filter ${jobs.length} jobs` : "Filter jobs"} className="w-full bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint" />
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
              shown.map((j) => {
                const on = sel?.fullName === j.fullName;
                return (
                  <button key={j.fullName} onClick={() => setSel(j)} title={j.fullName} className={cn("flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left", on ? "bg-fg text-bg" : "text-fg-2 hover:bg-surface")}>
                    <StateDot state={j.state} className="mt-1.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[12px] font-medium">{leaf(j)}</span>
                      {folder(j) && <span className={cn("block truncate font-mono text-[10.5px]", on ? "text-bg/60" : "text-faint")}>{folder(j)}</span>}
                    </span>
                    {j.kind === "multibranch" && <GitBranch size={11} className="mt-1 shrink-0 opacity-60" />}
                  </button>
                );
              })
            )}
            {jobs && !shown.length && !error && <div className="px-3 py-6 text-center text-[12px] text-muted">No jobs match.</div>}
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto">
          {sel ? (
            <JobPanel key={sel.fullName} job={sel} />
          ) : (
            <EmptyState icon={JenkinsIcon} title="Pick a job">Choose the job you deploy with — or press ⌘K and type the project name to jump straight to it.</EmptyState>
          )}
        </main>
      </div>
    </div>
  );
}

/** The local project this job builds — by project name, folder name or the git remote's repo name — and its branches. */
function useProjectBranches(jobName: string) {
  const projects = useWorkspaces((s) => s.projects);
  const [res, setRes] = useState<{ current?: string; local: string[]; remote: string[] }>({ local: [], remote: [] });
  useEffect(() => {
    let alive = true;
    const job = norm(jobName);
    const hit = (s: string) => norm(s).length > 3 && job.includes(norm(s));
    void (async () => {
      const list = Object.values(projects);
      let p = list.find((x) => hit(x.name) || hit(x.path.split("/").pop() ?? ""));
      if (!p) {
        for (const x of list) {
          const remotes = await remoteService.list(x.path).catch(() => []);
          if (remotes.some((r) => hit(r.url.split("/").pop()?.replace(/\.git$/, "") ?? ""))) {
            p = x;
            break;
          }
        }
      }
      if (!p) return alive && setRes({ local: [], remote: [] });
      const [bs, rs] = await Promise.all([branchService.list(p.path).catch(() => []), gitMore.remoteBranches(p.path).catch(() => [])]);
      if (alive) setRes({ current: bs.find((x) => x.current)?.name, local: bs.map((x) => x.name), remote: rs.map((r) => r.replace(/^[^/]+\//, "")).filter((r) => r !== "HEAD") });
    })();
    return () => void (alive = false);
  }, [projects, jobName]);
  return res;
}

function JobPanel({ job }: { job: Job }) {
  const [branches, setBranches] = useState<Job[] | null>(null);
  const [target, setTarget] = useState<Job | null>(job.kind === "multibranch" ? null : job);
  useEffect(() => {
    if (job.kind === "multibranch") branchesOf(job).then(setBranches, () => setBranches([]));
  }, [job]);

  return (
    <div className="p-5">
      <div className="mb-5 flex items-start gap-3">
        <div className="min-w-0">
          {folder(job) && <div className="mb-0.5 flex items-center gap-1 font-mono text-[11px] text-faint"><Folder size={11} /> {folder(job)}</div>}
          <h2 className="break-all font-mono text-[16px] font-semibold text-fg">{leaf(job)}</h2>
        </div>
        <button className={cn(smallButton, "ml-auto shrink-0")} onClick={() => void openUrl(buildUrl(job.segments))}>Open in Jenkins <ArrowUpRight size={11} /></button>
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
      {target && <Deploy key={target.fullName} job={target} label={job.kind === "multibranch" ? target.name : leaf(job)} />}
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

  const bp = detail ? branchParam(detail.params) : undefined;
  const recent = useMemo(() => [...new Set((detail?.builds ?? []).map((b) => (bp ? b.params[bp.name] : "")).filter((x): x is string => !!x))].slice(0, 8), [detail, bp]);
  const groups: BranchGroup[] = [
    ...(branches.current ? [{ label: "current branch", icon: "local" as const, items: [branches.current] }] : []),
    { label: "recently deployed", icon: "recent", items: recent },
    { label: "local", icon: "local", items: branches.local },
    { label: "remote", icon: "remote", items: branches.remote },
  ];
  // Never start empty: your current branch, else the last one deployed, else Jenkins' default.
  const fallback = branches.current ?? recent[0];
  useEffect(() => {
    if (bp && bp.type !== "choice" && fallback) setValues((v) => (v[bp.name] && v[bp.name] !== bp.value ? v : { ...v, [bp.name]: fallback }));
  }, [bp?.name, fallback]); // eslint-disable-line react-hooks/exhaustive-deps

  const deploy = async () => {
    const shownParams = detail?.params.map((p) => `${p.name} = ${p.type === "password" ? "•••" : values[p.name] ?? ""}`).join("\n");
    if (!(await confirmDialog({ title: `Deploy ${label}`, message: shownParams ? `Start a build with:\n${shownParams}` : "Start a build now?", okLabel: "Deploy", danger: false }))) return;
    setBusy("Queued…");
    setError(null);
    try {
      const id = await startBuild(job.segments, detail?.params.length ? values : null);
      const n = id ? await waitForBuild(id, (why) => setBusy(why || "Waiting in queue…"), { stop: false }) : null;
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
      <div className="rounded-xl bg-bg-2 p-4 ring-1 ring-line-soft">
        {detail && !!detail.params.length && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {detail.params.map((p) => (
              <label key={p.name} className="block">
                <div className="mb-1 font-mono text-[11px] text-muted" title={p.description}>{p.name}</div>
                {p.type === "choice" ? (
                  <select value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} className="h-8 w-full rounded-md bg-bg px-2 font-mono text-[12px] text-fg ring-1 ring-line outline-none">
                    {p.choices.map((c) => <option key={c}>{c}</option>)}
                  </select>
                ) : p === bp ? (
                  <BranchPicker value={values[p.name] ?? ""} onChange={(v) => setValues({ ...values, [p.name]: v })} groups={groups} current={branches.current} />
                ) : p.type === "boolean" ? (
                  <input type="checkbox" checked={values[p.name] === "true"} onChange={(e) => setValues({ ...values, [p.name]: String(e.target.checked) })} className="size-4 accent-fg" />
                ) : (
                  <>
                    <input
                      type={p.type === "password" ? "password" : "text"}
                      value={values[p.name] ?? ""}
                      onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                      className="h-8 w-full rounded-md bg-bg px-2.5 font-mono text-[12px] text-fg ring-1 ring-line outline-none focus:ring-fg/40"
                    />
                  </>
                )}
              </label>
            ))}
          </div>
        )}
        <div className="flex items-center gap-3">
          <button disabled={!!busy || !detail?.buildable} onClick={() => void deploy()} className="flex h-9 items-center gap-2 rounded-lg bg-fg px-4 text-[13px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {busy ? "Starting…" : `Deploy ${label}`}
          </button>
          {busy && <span className="truncate text-[12px] text-muted">{busy}</span>}
          {detail && !detail.buildable && <span className="text-[12px] text-muted">This job is disabled in Jenkins.</span>}
        </div>
      </div>
      {error && <div className="rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}

      {detail && (
        <div className="grid items-start gap-5 xl:grid-cols-[240px_1fr]">
          <div>
            <div className="mb-2 font-mono text-[11px] text-muted">Recent builds</div>
            <div className="space-y-0.5">
              {detail.builds.map((b) => {
                const br = bp ? b.params[bp.name] : undefined;
                return (
                  <button key={b.number} onClick={() => setBuild(b.number)} className={cn("flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left", build === b.number ? "bg-surface-2 text-fg ring-1 ring-line" : "text-fg-2 hover:bg-surface")}>
                    <StateDot state={b.state} className="mt-1.5" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="font-mono text-[12px] font-medium">#{b.number}</span>
                        <span className="text-[11px] text-muted">{STATE_LABEL[b.state]}</span>
                        <span className="ml-auto shrink-0 text-[10.5px] text-faint">{b.at ? timeAgo(b.at) : ""}</span>
                      </span>
                      <span className="block truncate text-[10.5px] text-faint">
                        {[br, b.by, b.durationMs ? duration(b.durationMs) : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                );
              })}
              {!detail.builds.length && <div className="text-[12px] text-muted">No builds yet.</div>}
            </div>
          </div>
          {build != null && <BuildPanel key={build} job={job} n={build} onDone={() => setTick((t) => t + 1)} />}
        </div>
      )}
    </div>
  );
}
