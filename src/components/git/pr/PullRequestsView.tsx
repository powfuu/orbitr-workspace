import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, GitPullRequest, Loader2, MessageSquare, Plus, RefreshCw, Search, Unplug } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { listPrs, repoOf, useBitbucket, type PrFilter, type Repo } from "../../../features/bitbucket/bitbucket";
import { reviewSummary, type BbPr } from "../../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../../lib/time";
import { cn } from "../../../lib/cn";
import { EmptyState, smallButton } from "../../jira/JiraBits";
import { Avatar, BitbucketConnect, PrStateChip } from "./PrBits";
import { PrDetail } from "./PrDetail";
import { PrCreate } from "./PrCreate";

const FILTERS: { id: PrFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "review", label: "To review" },
  { id: "mine", label: "Mine" },
  { id: "merged", label: "Merged" },
  { id: "declined", label: "Declined" },
];

/** Git → Pull requests: Bitbucket PRs of this project (list, detail, create). */
export function PullRequestsView({ repo: path }: { repo: string }) {
  const me = useBitbucket((s) => s.me);
  const [repo, setRepo] = useState<Repo | null | undefined>(undefined);
  useEffect(() => void repoOf(path).then(setRepo), [path]);

  if (!me) return <BitbucketConnect />;
  if (repo === undefined) return <div className="grid h-full place-items-center text-muted"><Loader2 size={16} className="animate-spin" /></div>;
  if (!repo) return <EmptyState icon={Unplug} title="Not a Bitbucket repository">This project has no bitbucket.org remote, so there are no pull requests to show.</EmptyState>;
  return <Prs path={path} repo={repo} />;
}

type Open = { kind: "pr"; id: number } | { kind: "new" } | null;

function Prs({ path, repo }: { path: string; repo: Repo }) {
  const [filter, setFilter] = useState<PrFilter>("open");
  const [prs, setPrs] = useState<BbPr[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(() => {
    setError(null);
    listPrs(repo, filter).then(setPrs, (e) => (setError(String(e)), setPrs([])));
  }, [repo, filter]);
  useEffect(() => {
    setPrs(null);
    load();
  }, [load]);

  const shown = useMemo(() => {
    const ql = q.toLowerCase();
    return (prs ?? []).filter((p) => !ql || `${p.title} ${p.source} ${p.author.name} #${p.id}`.toLowerCase().includes(ql));
  }, [prs, q]);
  const done = (id?: number) => {
    load();
    setOpen(id ? { kind: "pr", id } : null);
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(280px,360px)_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-line-soft">
        <div className="space-y-2 border-b border-line-soft p-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 flex-1 items-center gap-2 rounded-md bg-bg px-2.5 ring-1 ring-line focus-within:ring-fg/40">
              <Search size={12} className="text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter pull requests" className="w-full bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint" />
            </div>
            <button className={smallButton} onClick={load} title="Refresh"><RefreshCw size={12} /></button>
            <button onClick={() => setOpen({ kind: "new" })} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-2.5 font-mono text-[11px] font-medium text-bg hover:bg-fg/85"><Plus size={12} /> New PR</button>
          </div>
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-6 rounded-full px-2.5 font-mono text-[10.5px] ring-1 transition", filter === f.id ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}>
                {f.label}{filter === f.id && prs ? ` ${prs.length}` : ""}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {error && <div className="m-2 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}
          {!prs && Array.from({ length: 5 }, (_, i) => <div key={i} className="mb-1.5 h-[74px] animate-pulse rounded-lg bg-bg-2" />)}
          {prs && !shown.length && !error && (
            <EmptyState icon={GitPullRequest} title="No pull requests">{filter === "open" ? "Nothing open right now." : "Nothing here."}</EmptyState>
          )}
          {shown.map((p, i) => {
            const r = reviewSummary(p.reviewers);
            const on = open?.kind === "pr" && open.id === p.id;
            return (
              <motion.button
                key={p.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i, 12) * 0.02 }}
                onClick={() => setOpen({ kind: "pr", id: p.id })}
                className={cn("mb-1 w-full rounded-lg px-3 py-2.5 text-left ring-1 transition", on ? "bg-surface-2 ring-line" : "ring-transparent hover:bg-surface")}
              >
                <div className="flex items-start gap-2.5">
                  <Avatar user={p.author} size={22} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-fg">{p.title}</div>
                    <div className="mt-1 flex min-w-0 items-center gap-1 font-mono text-[10.5px] text-faint">
                      <span>#{p.id}</span>·<span className="truncate">{p.source}</span><ArrowRight size={9} className="shrink-0" /><span className="shrink-0">{p.destination}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[10.5px] text-muted">
                      {p.state !== "OPEN" || p.draft ? <PrStateChip state={p.state} draft={p.draft} /> : null}
                      {r.total > 0 && <span className={cn(r.changes ? "text-warning" : r.approved === r.total ? "text-success" : "")}>{r.approved}/{r.total} approved</span>}
                      {p.comments > 0 && <span className="flex items-center gap-0.5"><MessageSquare size={10} /> {p.comments}</span>}
                      <span className="ml-auto">{timeAgo(p.updated)}</span>
                    </div>
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </aside>
      <main className="min-h-0 min-w-0 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={open ? (open.kind === "pr" ? open.id : "new") : "none"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="min-h-full">
            {open?.kind === "pr" ? (
              <PrDetail repo={repo} id={open.id} onChanged={load} />
            ) : open?.kind === "new" ? (
              <PrCreate path={path} repo={repo} onCreated={(id) => done(id)} onCancel={() => setOpen(null)} />
            ) : (
              <EmptyState icon={GitPullRequest} title="Pick a pull request" actions={<button onClick={() => setOpen({ kind: "new" })} className={smallButton}><Plus size={12} /> New pull request</button>}>
                {repo.workspace}/{repo.repo}
              </EmptyState>
            )}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
