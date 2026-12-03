import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, ChevronRight, Download, FileText, Folder, FolderGit2, GitBranch, GitCommitHorizontal, GitPullRequest, Lock, RefreshCw, Search, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { repoOf, useBitbucket } from "../../features/bitbucket/bitbucket";
import { bbCommit, bbHome, bbPath, bbPr, bbRef, bbView, branches as loadBranches, openBbRepo, projectRepos, projects as loadProjects, searchRepos, useBbBrowse, type BbProject, workspaces as loadWorkspaces, type RepoRef, type RepoView } from "../../features/bitbucket/bitbucketBrowse";
import { pathCrumbs, type BbBranch, type BbRepo } from "../../features/bitbucket/bitbucketParse";
import { useWorkspaces } from "../../stores/workspaceStore";
import { useTabs } from "../../stores/tabStore";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { EmptyState, smallButton } from "../jira/JiraBits";
import { Breadcrumb, Skeleton, screenMotion } from "../ui/Breadcrumb";
import { BitbucketConnect, BitbucketLogo } from "../git/pr/PrBits";
import { PrDetail } from "../git/pr/PrDetail";
import { BranchPicker } from "../jenkins/BranchPicker";
import { FilesView } from "./BbFiles";
import { CommitsView, CommitDetail } from "./BbCommits";
import { BranchesView } from "./BbBranches";
import { BbPrList } from "./BbPrList";
import { CloneDialog } from "./CloneDialog";

const EASE = [0.2, 0, 0, 1] as const;

/** Bitbucket tab: connect (same session as Git → pull requests), dashboard → repo (files, commits, branches, PRs). */
export function BitbucketView() {
  const me = useBitbucket((s) => s.me);
  if (!isTauri) return <EmptyState icon={FolderGit2} title="Bitbucket works in the desktop app">It needs the macOS Keychain to keep your token safe.</EmptyState>;
  return me ? <Connected /> : <BitbucketConnect />;
}

function Connected() {
  const nav = useBbBrowse((s) => s.nav);
  const me = useBitbucket((s) => s.me);
  const r = nav.repo;
  const key = !r ? "home" : `${r.workspace}/${r.slug}`;
  const viewLabel: Record<RepoView, string> = { files: "Files", commits: "Commits", branches: "Branches", prs: "Pull requests" };
  const crumbs = [
    { key: "root", label: <><BitbucketLogo size={13} /> Bitbucket</>, onClick: r ? bbHome : undefined },
    ...(r ? [{ key: `ws${r.workspace}`, label: r.workspace, onClick: bbHome }] : []),
    ...(r ? [{ key: `r${r.slug}`, label: r.name, onClick: nav.view !== "files" || nav.path || nav.commit || nav.pr ? () => bbPath("") : undefined }] : []),
    ...(r && nav.view !== "files" ? [{ key: `v${nav.view}`, label: viewLabel[nav.view], onClick: nav.commit || nav.pr ? () => bbView(nav.view) : undefined }] : []),
    ...(r && nav.view === "files" ? pathCrumbs(nav.path).map((c, i, all) => ({ key: `p${c.path}`, label: c.name, onClick: i < all.length - 1 ? () => bbPath(c.path) : undefined })) : []),
    ...(r && nav.commit ? [{ key: `c${nav.commit}`, label: nav.commit.slice(0, 7) }] : []),
    ...(r && nav.pr ? [{ key: `pr${nav.pr.id}`, label: `#${nav.pr.id} ${nav.pr.title}` }] : []),
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-2">
        <Breadcrumb items={crumbs} />
        <span className="ml-auto hidden shrink-0 font-mono text-[11px] text-faint lg:inline">{me?.name}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={key} {...screenMotion} className="min-h-full">
            {!r ? <Dashboard /> : <RepoScreen repo={r} />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Dashboard

function RepoCard({ r, i }: { r: BbRepo; i: number }) {
  return (
    <motion.button
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: Math.min(i, 20) * 0.015, ease: EASE }}
      whileHover={{ y: -2 }}
      onClick={() => openBbRepo(r)}
      className="group flex min-w-0 flex-col rounded-xl bg-bg-2 p-4 text-left ring-1 ring-line-soft transition-shadow hover:shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)] hover:ring-line"
    >
      <span className="flex items-start gap-2">
        <span className="line-clamp-2 flex-1 font-mono text-[12.5px] font-medium leading-snug text-fg [overflow-wrap:anywhere]">{r.name}</span>
        {r.private && <Lock size={11} className="mt-0.5 shrink-0 text-faint" />}
      </span>
      {r.description && <span className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-muted">{r.description}</span>}
      <span className="mt-auto flex items-center gap-2 pt-2.5 font-mono text-[10.5px] text-faint">
        {r.project && <span className="truncate">{r.project}</span>}
        {r.language && <span>{r.language}</span>}
        <span className="ml-auto shrink-0">{timeAgo(r.updated)}</span>
      </span>
    </motion.button>
  );
}

const cardSkeletons = (n: number) => <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-[92px] rounded-xl" />)}</div>;

/** Accordion rows as they will look: chevron, folder, name + description, count — fading down the list. */
function ProjectSkeletons({ n }: { n: number }) {
  const widths = [42, 58, 34, 50, 38, 62, 46];
  return (
    <div>
      <Skeleton className="mb-5 h-3 w-20" />
      <div className="space-y-3">
      {Array.from({ length: n }, (_, i) => (
        <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 - i * 0.11 }} transition={{ delay: i * 0.04 }} className="flex items-center gap-3 rounded-xl px-5 py-3.5 ring-1 ring-line-soft">
          <Skeleton className="size-3.5 rounded-sm" />
          <Skeleton className="size-4 rounded" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5" style={{ width: `${widths[i % widths.length]}%` }} />
            <Skeleton className="h-2.5" style={{ width: `${widths[(i + 3) % widths.length]! - 12}%` }} />
          </div>
          <Skeleton className="h-3 w-14" />
        </motion.div>
      ))}
      </div>
    </div>
  );
}

/** One project as an accordion: its repos load the first time you open it. */
function ProjectRow({ ws, p, open, onToggle }: { ws: string; p: BbProject; open: boolean; onToggle: () => void }) {
  const [repos, setRepos] = useState<BbRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open && !repos) projectRepos(ws, p.key).then(setRepos, (e) => (setError(String(e)), setRepos([])));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cn("rounded-xl ring-1 transition-colors", open ? "bg-bg-2/60 ring-line" : "ring-line-soft hover:ring-line")}>
      <button onClick={onToggle} className="flex w-full items-center gap-3 px-5 py-3.5 text-left">
        <motion.span animate={{ rotate: open ? 90 : 0 }} transition={{ duration: 0.15 }}><ChevronRight size={14} className="text-faint" /></motion.span>
        <Folder size={15} className={open ? "text-fg" : "text-muted"} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[13px] font-medium text-fg">{p.name}</span>
          {p.description && <span className="block truncate text-[11.5px] text-muted">{p.description}</span>}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-faint">{repos ? `${repos.length} repos` : p.key}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden">
            <div className="px-5 pb-5">
              {error && <div className="mb-3 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
              {!repos ? cardSkeletons(3) : repos.length ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{repos.map((r, i) => <RepoCard key={r.slug} r={r} i={i} />)}</div>
              ) : (
                !error && <div className="py-3 text-center text-[12px] text-muted">No repositories in this project.</div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Dashboard() {
  const ws = useBbBrowse((s) => s.workspace);
  const openRepos = useBbBrowse((s) => s.openRepos);
  const [list, setList] = useState<{ slug: string; name: string }[] | null>(null);
  const [projs, setProjs] = useState<BbProject[] | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<BbRepo[] | null>(null);
  const [tick, setTick] = useState(0);

  // Workspaces → chosen one → its projects (a single quick call). Repos load per project.
  useEffect(() => {
    let alive = true;
    void (async () => {
      setError(null);
      setProjs(null);
      try {
        let w = list;
        if (!w) {
          w = await loadWorkspaces().catch(() => [] as { slug: string; name: string }[]);
          if (!w.length) {
            const fromRemotes = await Promise.all(Object.values(useWorkspaces.getState().projects).map((p) => repoOf(p.path).catch(() => null)));
            w = [...new Set([...fromRemotes.filter(Boolean).map((r) => r!.workspace), ...useBbBrowse.getState().openRepos.map((r) => r.workspace)])].map((slug) => ({ slug, name: slug }));
          }
          if (!alive) return;
          setList(w);
        }
        const pick = w.some((x) => x.slug === ws) ? ws : w[0]?.slug;
        if (!pick) return alive && setProjs([]);
        if (pick !== ws) return void useBbBrowse.setState({ workspace: pick });
        const ps = await loadProjects(pick);
        if (alive) setProjs(ps);
      } catch (e) {
        if (alive) (setError(String(e)), setProjs([]));
      }
    })();
    return () => void (alive = false);
  }, [ws, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search asks Bitbucket directly (debounced) instead of loading every repo.
  useEffect(() => {
    const text = q.trim();
    if (!text || !ws) return setFound(null);
    setFound(null);
    let alive = true;
    const t = setTimeout(() => void searchRepos(ws, text).then((r) => alive && setFound(r), (e) => alive && (setError(String(e)), setFound([]))), 300);
    return () => (clearTimeout(t), void (alive = false));
  }, [q, ws]);

  // Instant, typo-tolerant-ish: ignores case, accents, spaces and dashes; matches name or key.
  const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const matchProjs = projs && q.trim() ? projs.filter((p) => fold(`${p.name}${p.key}`).includes(fold(q))) : projs;

  const toggle = (key: string) => setExpanded((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-12">
      <div className="mb-10 text-center">
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.35, ease: EASE }} className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-bg-2 ring-1 ring-line-soft">
          <BitbucketLogo size={28} />
        </motion.div>
        <h1 className="font-mono text-[22px] font-semibold tracking-tight text-fg">Repositories</h1>
        <p className="mt-1 text-[12.5px] text-muted">Browse code, branches, commits and pull requests. Clone or edit and commit without opening Bitbucket.</p>
      </div>

      {list && list.length > 1 && (
        <div className="mb-5 flex flex-wrap justify-center gap-2">
          {list.map((w) => (
            <button key={w.slug} onClick={() => (useBbBrowse.setState({ workspace: w.slug }), setExpanded(new Set()))} className={cn("h-8 rounded-full px-3.5 font-mono text-[11.5px] ring-1 transition", ws === w.slug ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}>
              {w.name}
            </button>
          ))}
        </div>
      )}
      <div className="mx-auto mb-10 flex max-w-2xl items-center gap-2">
        <div className="flex h-11 flex-1 items-center gap-2.5 rounded-xl bg-bg-2 px-4 ring-1 ring-line focus-within:ring-fg/40">
          <Search size={15} className="text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search repositories in ${ws || "Bitbucket"}…`} className="w-full bg-transparent font-mono text-[13px] text-fg outline-none placeholder:text-faint" />
          {q && <button onClick={() => setQ("")} className="text-faint hover:text-fg"><X size={14} /></button>}
        </div>
        <button className={cn(smallButton, "h-11 px-3.5")} onClick={() => setTick((t) => t + 1)} title="Reload"><RefreshCw size={14} /></button>
      </div>

      {!!openRepos.length && !q && (
        <section className="mb-10">
          <div className="mb-3 font-mono text-[11px] lowercase text-faint">open</div>
          <div className="flex flex-wrap gap-2">
            {openRepos.map((r) => (
              <button key={`${r.workspace}/${r.slug}`} onClick={() => openBbRepo(r)} className="flex h-8 max-w-full items-center gap-2 rounded-lg bg-bg-2 px-3 font-mono text-[12px] text-fg-2 ring-1 ring-line-soft hover:text-fg hover:ring-line">
                <FolderGit2 size={12} /> <span className="truncate">{r.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {error && <div className="mb-6 rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}

      {q.trim() ? (
        <div className="space-y-10">
          {/* Projects first: filtered instantly from what's already loaded. */}
          <section>
            <div className="mb-3 font-mono text-[11px] lowercase text-faint">projects{matchProjs ? ` ${matchProjs.length}` : ""}</div>
            {!matchProjs ? (
              <ProjectSkeletons n={3} />
            ) : matchProjs.length ? (
              <div className="space-y-2.5">
                {matchProjs.map((p) => <ProjectRow key={p.key} ws={ws} p={p} open={expanded.has(p.key)} onToggle={() => toggle(p.key)} />)}
              </div>
            ) : (
              <div className="text-[12px] text-muted">No project matches.</div>
            )}
          </section>
          <section>
            <div className="mb-3 flex items-center gap-2 font-mono text-[11px] lowercase text-faint">repositories{found ? ` ${found.length}` : ""} {!found && <RefreshCw size={10} className="animate-spin" />}</div>
            {!found ? cardSkeletons(3) : found.length ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{found.map((r, i) => <RepoCard key={r.slug} r={r} i={i} />)}</div>
            ) : (
              <div className="text-[12px] text-muted">No repository named like “{q.trim()}”.</div>
            )}
          </section>
        </div>
      ) : !projs ? (
        <ProjectSkeletons n={7} />
      ) : projs.length ? (
        <div className="space-y-3">
          <div className="mb-5 font-mono text-[11px] lowercase text-faint">{projs.length} projects</div>
          {projs.map((p, i) => (
            <motion.div key={p.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 20) * 0.015 }}>
              <ProjectRow ws={ws} p={p} open={expanded.has(p.key)} onToggle={() => toggle(p.key)} />
            </motion.div>
          ))}
        </div>
      ) : (
        !error && (
          <EmptyState icon={FolderGit2} title={list && !list.length ? "No workspaces found" : "No projects"}>
            {list && !list.length ? "Your token can't list workspaces (add the read:workspace scope) and no local project points to Bitbucket yet." : "Search above to find a repository."}
          </EmptyState>
        )
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Repo

const VIEWS: { id: RepoView; label: string; icon: typeof FileText }[] = [
  { id: "files", label: "Files", icon: FileText },
  { id: "commits", label: "Commits", icon: GitCommitHorizontal },
  { id: "branches", label: "Branches", icon: GitBranch },
  { id: "prs", label: "Pull requests", icon: GitPullRequest },
];

function RepoScreen({ repo }: { repo: RepoRef }) {
  const nav = useBbBrowse((s) => s.nav);
  const [branches, setBranches] = useState<BbBranch[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => void loadBranches(repo).then(setBranches, () => setBranches([])), [repo, tick]);
  const ref = nav.ref || repo.mainBranch;
  const showRef = nav.view === "files" || nav.view === "commits";

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      <div className="mb-6 flex flex-wrap items-start gap-4">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-bg-2 ring-1 ring-line-soft"><FolderGit2 size={20} className="text-fg" /></div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 font-mono text-[11px] text-faint">{repo.workspace}</div>
          <h1 className="font-mono text-[18px] font-semibold leading-snug text-fg [overflow-wrap:anywhere]">{repo.name}</h1>
        </div>
        <div className="flex shrink-0 gap-2">
          <CloneButton repo={repo} branches={branches.map((b) => b.name)} />
          <button className={smallButton} onClick={() => void openUrl(`https://bitbucket.org/${repo.workspace}/${repo.slug}`)}>Bitbucket <ArrowUpRight size={11} /></button>
        </div>
      </div>

      <div className="mb-8 flex flex-wrap items-center gap-3 border-b border-line-soft">
        <div className="flex gap-1">
          {VIEWS.map((v) => (
            <button key={v.id} onClick={() => bbView(v.id)} className={cn("relative flex h-9 items-center gap-1.5 px-3 font-mono text-[12px]", nav.view === v.id ? "text-fg" : "text-muted hover:text-fg-2")}>
              <v.icon size={13} /> {v.label}
              {nav.view === v.id && <motion.span layoutId="bb-view" transition={{ type: "spring", bounce: 0.15, duration: 0.3 }} className="absolute inset-x-1 bottom-0 h-[2px] bg-accent" />}
            </button>
          ))}
        </div>
        {showRef && (
          <div className="mb-1.5 ml-auto w-64">
            <BranchPicker value={ref} onChange={bbRef} groups={[{ label: "branches", icon: "remote", items: branches.map((b) => b.name) }]} />
          </div>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={`${nav.view}:${nav.ref}:${nav.path}:${nav.commit ?? ""}:${nav.pr?.id ?? ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease: EASE }}>
      {nav.view === "files" ? (
        <FilesView repo={repo} gitRef={ref} path={nav.path} file={nav.file} branches={branches.map((b) => b.name)} />
      ) : nav.view === "commits" ? (
        nav.commit ? <CommitDetail repo={repo} hash={nav.commit} /> : <CommitsView repo={repo} gitRef={ref} onOpen={bbCommit} />
      ) : nav.view === "branches" ? (
        <BranchesView repo={repo} branches={branches} onChanged={() => setTick((t) => t + 1)} />
      ) : nav.pr ? (
        <div className="-mx-8 -my-10"><PrDetail repo={{ workspace: repo.workspace, repo: repo.slug }} id={nav.pr.id} onChanged={() => undefined} onLoaded={(title) => nav.pr && title !== nav.pr.title && bbPr({ id: nav.pr.id, title })} /></div>
      ) : (
        <BbPrList repo={repo} onOpen={(p) => bbPr({ id: p.id, title: p.title })} />
      )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function CloneButton({ repo, branches }: { repo: RepoRef; branches: string[] }) {
  const [open, setOpen] = useState(false);
  const projects = useWorkspaces((s) => s.projects);
  const existing = Object.values(projects).find((p) => p.path.split("/").pop() === repo.slug);
  if (existing) return <button className={smallButton} onClick={() => useTabs.getState().open({ type: "project", id: existing.id })}><FolderGit2 size={12} /> Open project</button>;
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-2.5 font-mono text-[11px] font-medium text-bg hover:bg-fg/85">
        <Download size={12} /> Clone
      </button>
      <AnimatePresence>{open && <CloneDialog repo={repo} branches={branches} onClose={() => setOpen(false)} />}</AnimatePresence>
    </>
  );
}
