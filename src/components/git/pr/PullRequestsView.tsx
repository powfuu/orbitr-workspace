import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronRight, GitPullRequest, Loader2, MessageSquare, Plus, RefreshCw, Search, Unplug, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { listPrs, repoOf, useBitbucket, type PrFilter, type Repo } from "../../../features/bitbucket/bitbucket";
import { reviewSummary, type BbPr } from "../../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../../lib/time";
import { cn } from "../../../lib/cn";
import { EmptyState, smallButton } from "../../jira/JiraBits";
import { Breadcrumb, Skeleton, screenMotion } from "../../ui/Breadcrumb";
import { Avatar, BitbucketConnect, BitbucketLogo, PrStateChip } from "./PrBits";
import { PrDetail } from "./PrDetail";
import { PrCreate } from "./PrCreate";

const FILTERS: { id: PrFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "review", label: "To review" },
  { id: "mine", label: "Mine" },
  { id: "merged", label: "Merged" },
  { id: "declined", label: "Declined" },
];

type Screen = { kind: "list" } | { kind: "pr"; id: number; title: string } | { kind: "new" };
/** Where each project's PR tab is (kept while the app runs, so leaving and coming back lands there). */
const useNav = create<{ byRepo: Record<string, { screen: Screen; filter: PrFilter }> }>()(() => ({ byRepo: {} }));
const navOf = (path: string) => useNav.getState().byRepo[path] ?? { screen: { kind: "list" } as Screen, filter: "open" as PrFilter };
const setNav = (path: string, p: Partial<{ screen: Screen; filter: PrFilter }>) => useNav.setState((s) => ({ byRepo: { ...s.byRepo, [path]: { ...navOf(path), ...p } } }));

/** Git → Pull requests: Bitbucket PRs of this project — list → pull request / new, with a breadcrumb. */
export function PullRequestsView({ repo: path }: { repo: string }) {
  const me = useBitbucket((s) => s.me);
  const [repo, setRepo] = useState<Repo | null | undefined>(undefined);
  useEffect(() => void repoOf(path).then(setRepo), [path]);

  if (!me) return <BitbucketConnect />;
  if (repo === undefined) return <div className="grid h-full place-items-center text-muted"><Loader2 size={16} className="animate-spin" /></div>;
  if (!repo) return <EmptyState icon={Unplug} title="Not a Bitbucket repository">This project has no bitbucket.org remote, so there are no pull requests to show.</EmptyState>;
  return <Prs path={path} repo={repo} />;
}

function Prs({ path, repo }: { path: string; repo: Repo }) {
  const nav = useNav((s) => s.byRepo[path]) ?? navOf(path);
  const { screen } = nav;
  const go = (s: Screen) => setNav(path, { screen: s });
  const [reload, setReload] = useState(0);

  const crumbs = [
    { key: "root", label: <><BitbucketLogo size={13} /> Pull requests</>, onClick: screen.kind !== "list" ? () => go({ kind: "list" }) : undefined },
    ...(screen.kind === "pr" ? [{ key: `pr${screen.id}`, label: `#${screen.id} ${screen.title}` }] : []),
    ...(screen.kind === "new" ? [{ key: "new", label: "New pull request" }] : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-5 py-2">
        <Breadcrumb items={crumbs} />
        <span className="ml-auto hidden shrink-0 font-mono text-[11px] text-faint md:inline">{repo.workspace}/{repo.repo}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={screen.kind === "pr" ? `pr${screen.id}` : screen.kind} {...screenMotion} className="min-h-full">
            {screen.kind === "list" ? (
              <List repo={repo} filter={nav.filter} setFilter={(f) => setNav(path, { filter: f })} reload={reload} onOpen={(p) => go({ kind: "pr", id: p.id, title: p.title })} onNew={() => go({ kind: "new" })} />
            ) : screen.kind === "pr" ? (
              <PrDetail repo={repo} id={screen.id} onChanged={() => setReload((r) => r + 1)} onLoaded={(title) => title !== screen.title && go({ ...screen, title })} />
            ) : (
              <PrCreate path={path} repo={repo} onCreated={(id) => (setReload((r) => r + 1), go({ kind: "pr", id, title: "" }))} onCancel={() => go({ kind: "list" })} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex gap-4 rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft" style={{ opacity: 1 - i * 0.15 }}>
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

function List({ repo, filter, setFilter, reload, onOpen, onNew }: { repo: Repo; filter: PrFilter; setFilter: (f: PrFilter) => void; reload: number; onOpen: (p: BbPr) => void; onNew: () => void }) {
  const [prs, setPrs] = useState<BbPr[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const load = useCallback(() => {
    setError(null);
    setPrs(null);
    listPrs(repo, filter).then(setPrs, (e) => (setError(String(e)), setPrs([])));
  }, [repo, filter]);
  useEffect(load, [load, reload]);

  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    return (prs ?? []).filter((p) => !ql || `${p.title} ${p.source} ${p.author.name} #${p.id}`.toLowerCase().includes(ql));
  }, [prs, q]);

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-10">
      <div className="mb-8 flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="font-mono text-[20px] font-semibold tracking-tight text-fg">Pull requests</h1>
          <p className="mt-1 text-[12.5px] text-muted">Review, comment and merge without opening Bitbucket.</p>
        </div>
        <motion.button whileTap={{ scale: 0.97 }} onClick={onNew} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85">
          <Plus size={13} /> New pull request
        </motion.button>
      </div>

      <div className="mb-4 flex items-center gap-2">
        <div className="flex h-10 flex-1 items-center gap-2.5 rounded-xl bg-bg-2 px-4 ring-1 ring-line focus-within:ring-fg/40">
          <Search size={14} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title, branch, author or #id" className="w-full bg-transparent text-[13px] text-fg outline-none placeholder:text-faint" />
          {q && <button onClick={() => setQ("")} className="text-faint hover:text-fg"><X size={13} /></button>}
        </div>
        <button className={cn(smallButton, "h-10 px-3")} onClick={load} title="Refresh"><RefreshCw size={14} /></button>
      </div>
      <div className="mb-8 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-8 rounded-full px-3.5 font-mono text-[11.5px] ring-1 transition", filter === f.id ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}>
            {f.label}{filter === f.id && prs ? <span className="ml-1.5 opacity-60">{prs.length}</span> : null}
          </button>
        ))}
      </div>

      {error && <div className="mb-4 rounded-lg bg-error/10 px-4 py-3 text-[12.5px] leading-relaxed text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
      {!prs ? (
        <ListSkeleton />
      ) : !shown.length && !error ? (
        <EmptyState icon={GitPullRequest} title="No pull requests" actions={<button onClick={onNew} className={smallButton}><Plus size={12} /> New pull request</button>}>
          {q ? "Nothing matches your search." : filter === "open" ? "Nothing open right now." : "Nothing here."}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {shown.map((p, i) => {
            const r = reviewSummary(p.reviewers);
            return (
              <motion.button
                key={p.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i, 15) * 0.03, duration: 0.25 }}
                whileHover={{ y: -2 }}
                onClick={() => onOpen(p)}
                className="group flex w-full items-start gap-4 rounded-xl bg-bg-2 p-5 text-left ring-1 ring-line-soft transition-shadow hover:shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)] hover:ring-line"
              >
                <Avatar user={p.author} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1 text-[14px] font-medium leading-snug text-fg [overflow-wrap:anywhere]">{p.title}</div>
                    {(p.state !== "OPEN" || p.draft) && <PrStateChip state={p.state} draft={p.draft} />}
                  </div>
                  <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-muted">
                    <span className="text-faint">#{p.id}</span>
                    <span className="max-w-full truncate rounded bg-surface px-1.5 py-0.5 text-fg-2 ring-1 ring-line-soft">{p.source}</span>
                    <ArrowRight size={11} className="shrink-0 text-faint" />
                    <span className="max-w-full truncate rounded bg-surface px-1.5 py-0.5 text-fg-2 ring-1 ring-line-soft">{p.destination}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted">
                    <span>{p.author.name}</span>
                    {r.total > 0 && (
                      <span className="flex items-center gap-1.5">
                        <span className="flex -space-x-1.5">{p.reviewers.filter((x) => x.reviewer).slice(0, 4).map((x) => <Avatar key={x.uuid} user={x} size={18} state={x.state} />)}</span>
                        <span className={cn(r.changes ? "text-warning" : r.approved === r.total ? "text-success" : "")}>{r.approved}/{r.total} approved</span>
                      </span>
                    )}
                    {p.comments > 0 && <span className="flex items-center gap-1"><MessageSquare size={11} /> {p.comments}</span>}
                    <span className="ml-auto">updated {timeAgo(p.updated)}</span>
                  </div>
                </div>
                <ChevronRight size={16} className="mt-2.5 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
              </motion.button>
            );
          })}
        </div>
      )}
    </div>
  );
}
