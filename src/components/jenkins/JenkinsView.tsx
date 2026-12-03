import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, ChevronRight, Folder, GitBranch, Loader2, Play, RefreshCw, Search, WifiOff, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import { branchesOf, buildUrl, goDashboard, jobDetail, listJobs, openBuild, openJob, startBuild, useJenkins, waitForBuild, type Job, type JobDetail, type JobRef } from "../../features/jenkins/jenkins";
import { branchParam, duration, type BuildState } from "../../features/jenkins/jenkinsParse";
import { useWorkspaces } from "../../stores/workspaceStore";
import { branchService, gitMore, remoteService } from "../../services/git";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { EmptyState, smallButton } from "../jira/JiraBits";
import { JenkinsConnect } from "./JenkinsConnect";
import { JenkinsIcon, STATE_LABEL, StateDot, VpnBadge } from "./JenkinsBits";
import { BuildPanel } from "./JenkinsBuild";
import { BranchPicker, type BranchGroup } from "./BranchPicker";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const leaf = (j: JobRef) => decodeURIComponent(j.segments[j.segments.length - 1] ?? j.fullName);
const folder = (j: JobRef) => j.segments.slice(0, -1).map(decodeURIComponent).join(" / ");
const EASE = [0.2, 0, 0, 1] as const;
const screen = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.22, ease: EASE } };

/** Jenkins tab: connect screen, or dashboard → job → build (breadcrumb on top, position remembered). */
export function JenkinsView() {
  const me = useJenkins((s) => s.me);
  if (!isTauri) return <EmptyState icon={JenkinsIcon} title="Jenkins works in the desktop app">It needs the macOS Keychain to keep your token safe.</EmptyState>;
  return me ? <Connected /> : <JenkinsConnect />;
}

function Connected() {
  const { nav, me, url } = useJenkins();
  const key = nav.job ? `${nav.job.fullName}#${nav.build ?? ""}` : "dash";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-2.5">
        <Breadcrumb />
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden truncate font-mono text-[11px] text-faint lg:inline">{me} · {url.replace(/^https?:\/\//, "")}</span>
          <VpnBadge />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={key} {...screen} className="min-h-full">
            {!nav.job ? <Dashboard /> : nav.build == null ? <JobScreen job={nav.job} /> : <BuildScreen job={nav.job} n={nav.build} />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function Crumb({ children, onClick, current }: { children: React.ReactNode; onClick?: () => void; current?: boolean }) {
  return (
    <motion.button
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -6 }}
      transition={{ duration: 0.18, ease: EASE }}
      disabled={!onClick}
      onClick={onClick}
      className={cn("flex h-7 max-w-[22rem] items-center gap-1.5 truncate rounded-md px-2 font-mono text-[12px]", current ? "font-semibold text-fg" : "text-muted hover:bg-surface hover:text-fg", !onClick && "cursor-default hover:bg-transparent")}
    >
      {children}
    </motion.button>
  );
}

function Breadcrumb() {
  const { job, build } = useJenkins((s) => s.nav);
  const sep = <ChevronRight size={12} className="shrink-0 text-faint" />;
  return (
    <nav className="flex min-w-0 items-center gap-0.5">
      <Crumb onClick={job ? goDashboard : undefined} current={!job}>
        <JenkinsIcon size={15} /> Jenkins
      </Crumb>
      <AnimatePresence initial={false}>
        {job && folder(job) && (
          <motion.span key="f" layout className="flex items-center gap-0.5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {sep}
            <Crumb><Folder size={11} /> {folder(job)}</Crumb>
          </motion.span>
        )}
        {job && (
          <motion.span key={`j${job.fullName}`} layout className="flex min-w-0 items-center gap-0.5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {sep}
            <Crumb onClick={build != null ? () => openBuild(null) : undefined} current={build == null}>{leaf(job)}</Crumb>
          </motion.span>
        )}
        {job && build != null && (
          <motion.span key={`b${build}`} layout className="flex items-center gap-0.5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {sep}
            <Crumb current>#{build}</Crumb>
          </motion.span>
        )}
      </AnimatePresence>
    </nav>
  );
}

// ---------------------------------------------------------------- Screen 1: dashboard

const STAT: { id: BuildState | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "failed", label: "Failing" },
  { id: "running", label: "Running" },
  { id: "unstable", label: "Unstable" },
  { id: "success", label: "Passing" },
];

function Dashboard() {
  const vpn = useJenkins((s) => s.vpn);
  const openJobs = useJenkins((s) => s.openJobs);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [state, setState] = useState<BuildState | "all">("all");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setError(null);
    listJobs().then(setJobs, (e) => setError(String(e)));
  }, [tick, vpn]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: jobs?.length ?? 0 };
    for (const j of jobs ?? []) c[j.state] = (c[j.state] ?? 0) + 1;
    return c;
  }, [jobs]);
  const shown = useMemo(() => (jobs ?? []).filter((j) => (state === "all" || j.state === state) && norm(j.fullName).includes(norm(q))), [jobs, q, state]);

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <div className="mb-8 text-center">
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.35, ease: EASE }} className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-bg-2 ring-1 ring-line-soft">
          <JenkinsIcon size={28} />
        </motion.div>
        <h1 className="font-mono text-[22px] font-semibold tracking-tight text-fg">Deploys</h1>
        <p className="mt-1 text-[12.5px] text-muted">Pick a job to deploy a branch, see its history and follow the logs.</p>
      </div>

      <div className="mx-auto mb-4 flex max-w-2xl items-center gap-2">
        <div className="flex h-11 flex-1 items-center gap-2.5 rounded-xl bg-bg-2 px-4 ring-1 ring-line focus-within:ring-fg/40">
          <Search size={15} className="text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={jobs ? `Search ${jobs.length} jobs…` : "Search jobs…"} className="w-full bg-transparent font-mono text-[13px] text-fg outline-none placeholder:text-faint" />
          {q && <button onClick={() => setQ("")} className="text-faint hover:text-fg"><X size={14} /></button>}
        </div>
        <button className={cn(smallButton, "h-11 px-3.5")} onClick={() => setTick((t) => t + 1)} title="Reload jobs"><RefreshCw size={14} /></button>
      </div>

      <div className="mb-8 flex flex-wrap justify-center gap-1.5">
        {STAT.map((s) => (
          <button
            key={s.id}
            onClick={() => setState(s.id)}
            className={cn("flex h-7 items-center gap-1.5 rounded-full px-3 font-mono text-[11px] ring-1 transition", state === s.id ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}
          >
            {s.id !== "all" && <StateDot state={s.id} />} {s.label} <span className="opacity-60">{counts[s.id] ?? 0}</span>
          </button>
        ))}
      </div>

      {!!openJobs.length && !q && state === "all" && (
        <section className="mb-8">
          <div className="mb-2 font-mono text-[11px] lowercase text-faint">open</div>
          <div className="flex flex-wrap gap-2">
            {openJobs.map((j) => (
              <button key={j.fullName} onClick={() => openJob(j)} className="flex h-8 items-center gap-2 rounded-lg bg-bg-2 px-3 font-mono text-[12px] text-fg-2 ring-1 ring-line-soft hover:text-fg hover:ring-line">
                <JenkinsIcon size={12} /> {leaf(j)}
              </button>
            ))}
          </div>
        </section>
      )}

      {error ? (
        <EmptyState icon={WifiOff} tone="error" title="Can't load jobs" actions={<button className={smallButton} onClick={() => setTick((t) => t + 1)}>Retry</button>}>
          {error.replace(/^Error:\s*/, "")}
        </EmptyState>
      ) : !jobs ? (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 9 }, (_, i) => <div key={i} className="h-[68px] animate-pulse rounded-xl bg-bg-2 ring-1 ring-line-soft" />)}
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((j, i) => (
            <motion.button
              key={j.fullName}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(i, 30) * 0.012, ease: EASE }}
              whileHover={{ y: -2 }}
              onClick={() => openJob(j)}
              title={j.fullName}
              className="group flex min-w-0 items-start gap-3 rounded-xl bg-bg-2 p-3.5 text-left ring-1 ring-line-soft transition-shadow hover:shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)] hover:ring-line"
            >
              <StateDot state={j.state} className="mt-1.5" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-all font-mono text-[12.5px] font-medium leading-snug text-fg">{leaf(j)}</span>
                <span className="mt-1 flex items-center gap-1.5 font-mono text-[10.5px] text-faint">
                  {folder(j) && <><Folder size={10} /> {folder(j)} · </>}
                  {j.kind === "multibranch" ? <><GitBranch size={10} /> branches</> : STATE_LABEL[j.state]}
                </span>
              </span>
              <ChevronRight size={14} className="mt-1 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
            </motion.button>
          ))}
        </div>
      )}
      {jobs && !shown.length && !error && <EmptyState icon={Search} title="No jobs match">Try another name or clear the filter.</EmptyState>}
    </div>
  );
}

// ---------------------------------------------------------------- Screen 2: job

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

function JobScreen({ job }: { job: JobRef }) {
  const [branches, setBranches] = useState<Job[] | null>(null);
  useEffect(() => {
    if (job.kind === "multibranch") branchesOf({ ...job, name: leaf(job), state: "none" } as Job).then(setBranches, () => setBranches([]));
  }, [job]);

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="mb-6 flex items-start gap-4">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-bg-2 ring-1 ring-line-soft"><JenkinsIcon size={22} /></div>
        <div className="min-w-0">
          {folder(job) && <div className="mb-0.5 flex items-center gap-1 font-mono text-[11px] text-faint"><Folder size={11} /> {folder(job)}</div>}
          <h1 className="break-all font-mono text-[18px] font-semibold leading-tight text-fg">{leaf(job)}</h1>
        </div>
        <button className={cn(smallButton, "ml-auto shrink-0")} onClick={() => void openUrl(buildUrl(job.segments))}>Open in Jenkins <ArrowUpRight size={11} /></button>
      </div>
      {job.kind === "multibranch" ? (
        <div>
          <div className="mb-2 font-mono text-[11px] lowercase text-faint">branches</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {!branches && <Loader2 size={16} className="animate-spin text-muted" />}
            {branches?.map((b) => (
              <button key={b.fullName} onClick={() => openJob(b)} className="flex items-center gap-2.5 rounded-xl bg-bg-2 p-3 text-left font-mono text-[12.5px] text-fg-2 ring-1 ring-line-soft hover:text-fg hover:ring-line">
                <StateDot state={b.state} /> {b.name} <ChevronRight size={13} className="ml-auto text-faint" />
              </button>
            ))}
            {branches?.length === 0 && <span className="text-[12px] text-muted">No branches.</span>}
          </div>
        </div>
      ) : (
        <Deploy job={job} />
      )}
    </div>
  );
}

function Deploy({ job }: { job: JobRef }) {
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const branches = useProjectBranches(job.fullName);

  useEffect(() => {
    jobDetail(job.segments).then((d) => {
      setDetail(d);
      setValues((v) => (Object.keys(v).length ? v : Object.fromEntries(d.params.map((p) => [p.name, p.value]))));
    }, (e) => setError(String(e)));
  }, [job, tick]);
  // Keep the history fresh while something is running.
  useEffect(() => {
    if (!detail?.builds.some((b) => b.state === "running")) return;
    const t = window.setTimeout(() => setTick((x) => x + 1), 4000);
    return () => clearTimeout(t);
  }, [detail]);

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
    if (!(await confirmDialog({ title: `Deploy ${leaf(job)}`, message: shownParams ? `Start a build with:\n${shownParams}` : "Start a build now?", okLabel: "Deploy", danger: false }))) return;
    setBusy("Queued…");
    setError(null);
    try {
      const id = await startBuild(job.segments, detail?.params.length ? values : null);
      const n = id ? await waitForBuild(id, (why) => setBusy(why || "Waiting in queue…"), { stop: false }) : null;
      if (n) openBuild(n);
      else setTick((t) => t + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const last = detail?.builds[0];
  const lastOk = detail?.builds.find((b) => b.state === "success");
  if (!detail && !error) return <div className="grid place-items-center py-16 text-muted"><Loader2 size={18} className="animate-spin" /></div>;
  return (
    <div className="space-y-6">
      {detail && (
        <div className="grid gap-2 sm:grid-cols-3">
          {[
            { k: "Last build", v: last ? `#${last.number} · ${STATE_LABEL[last.state]}` : "—", s: last?.state, sub: last?.at ? timeAgo(last.at) : "" },
            { k: "Last success", v: lastOk ? `#${lastOk.number}` : "—", s: lastOk ? ("success" as const) : undefined, sub: lastOk?.at ? timeAgo(lastOk.at) : "" },
            { k: "Builds shown", v: String(detail.builds.length), sub: `${detail.builds.filter((b) => b.state === "failed").length} failed` },
          ].map((c, i) => (
            <motion.div key={c.k} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, ease: EASE }} className="rounded-xl bg-bg-2 px-4 py-3 ring-1 ring-line-soft">
              <div className="font-mono text-[10.5px] lowercase text-faint">{c.k}</div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[13.5px] font-semibold text-fg">{c.s && <StateDot state={c.s} />}{c.v}</div>
              <div className="text-[11px] text-muted">{c.sub}</div>
            </motion.div>
          ))}
        </div>
      )}

      <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
        <div className="mb-3 font-mono text-[11px] lowercase text-faint">deploy</div>
        {detail && !!detail.params.length && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            {detail.params.map((p) => (
              <label key={p.name} className={cn("block", p === bp && "sm:col-span-2")}>
                <div className="mb-1 font-mono text-[11px] text-muted" title={p.description}>{p.name}</div>
                {p === bp ? (
                  <BranchPicker value={values[p.name] ?? ""} onChange={(v) => setValues({ ...values, [p.name]: v })} groups={groups} current={branches.current} />
                ) : p.type === "choice" ? (
                  <select value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} className="h-9 w-full rounded-md bg-bg px-2 font-mono text-[12px] text-fg ring-1 ring-line outline-none">
                    {p.choices.map((c) => <option key={c}>{c}</option>)}
                  </select>
                ) : p.type === "boolean" ? (
                  <input type="checkbox" checked={values[p.name] === "true"} onChange={(e) => setValues({ ...values, [p.name]: String(e.target.checked) })} className="size-4 accent-fg" />
                ) : (
                  <input
                    type={p.type === "password" ? "password" : "text"}
                    value={values[p.name] ?? ""}
                    onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                    className="h-9 w-full rounded-md bg-bg px-2.5 font-mono text-[12px] text-fg ring-1 ring-line outline-none focus:ring-fg/40"
                  />
                )}
              </label>
            ))}
          </div>
        )}
        <div className="flex items-center gap-3">
          <motion.button whileTap={{ scale: 0.97 }} disabled={!!busy || !detail?.buildable} onClick={() => void deploy()} className="flex h-10 items-center gap-2 rounded-lg bg-fg px-5 text-[13px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {busy ? "Starting…" : "Deploy"}
          </motion.button>
          {busy && <span className="truncate text-[12px] text-muted">{busy}</span>}
          {detail && !detail.buildable && <span className="text-[12px] text-muted">This job is disabled in Jenkins.</span>}
        </div>
      </div>
      {error && <div className="rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}

      {detail && (
        <section>
          <div className="mb-2 font-mono text-[11px] lowercase text-faint">history</div>
          <div className="overflow-hidden rounded-xl ring-1 ring-line-soft">
            {detail.builds.map((b, i) => (
              <motion.button
                key={b.number}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: Math.min(i, 15) * 0.02 }}
                onClick={() => openBuild(b.number)}
                className="group grid w-full grid-cols-[16px_64px_90px_1fr_auto] items-center gap-3 border-b border-line-soft bg-bg-2 px-4 py-2.5 text-left last:border-b-0 hover:bg-surface"
              >
                <StateDot state={b.state} />
                <span className="font-mono text-[12.5px] font-semibold text-fg">#{b.number}</span>
                <span className="text-[12px] text-muted">{STATE_LABEL[b.state]}</span>
                <span className="min-w-0 truncate font-mono text-[11.5px] text-fg-2">
                  {bp && b.params[bp.name] && <><GitBranch size={10} className="mr-1 inline text-faint" />{b.params[bp.name]}</>}
                  <span className="text-faint">{[b.by, b.durationMs ? duration(b.durationMs) : ""].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
                </span>
                <span className="flex items-center gap-2 text-[11px] text-faint">
                  {b.at ? timeAgo(b.at) : ""}
                  <ChevronRight size={13} className="opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
              </motion.button>
            ))}
            {!detail.builds.length && <div className="bg-bg-2 px-4 py-6 text-center text-[12px] text-muted">No builds yet.</div>}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Screen 3: build

function BuildScreen({ job, n }: { job: JobRef; n: number }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-6">
      <BuildPanel job={job} n={n} onDone={() => undefined} />
    </div>
  );
}
