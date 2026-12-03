import { motion } from "framer-motion";
import { ArrowRight, ChevronRight, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { listPrs, type PrFilter } from "../../features/bitbucket/bitbucket";
import type { RepoRef } from "../../features/bitbucket/bitbucketBrowse";
import { reviewSummary, type BbPr } from "../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/Breadcrumb";
import { EmptyState } from "../jira/JiraBits";
import { Avatar, PrStateChip } from "../git/pr/PrBits";
import { GitPullRequest } from "lucide-react";

const FILTERS: { id: PrFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "review", label: "To review" },
  { id: "mine", label: "Mine" },
  { id: "merged", label: "Merged" },
  { id: "declined", label: "Declined" },
];

/** Pull requests of a repo (opening one shows the same detail as Git → pull requests). */
export function BbPrList({ repo, onOpen }: { repo: RepoRef; onOpen: (p: BbPr) => void }) {
  const [filter, setFilter] = useState<PrFilter>("open");
  const [prs, setPrs] = useState<BbPr[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPrs(null);
    listPrs({ workspace: repo.workspace, repo: repo.slug }, filter).then(setPrs, (e) => (setError(String(e)), setPrs([])));
  }, [repo, filter]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-8 rounded-full px-3.5 font-mono text-[11.5px] ring-1 transition", filter === f.id ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line hover:bg-surface")}>{f.label}</button>
        ))}
      </div>
      {error && <div className="rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
      {!prs ? (
        <div className="space-y-3">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : !prs.length ? (
        <EmptyState icon={GitPullRequest} title="No pull requests">Nothing here.</EmptyState>
      ) : (
        <div className="space-y-3">
          {prs.map((p, i) => {
            const r = reviewSummary(p.reviewers);
            return (
              <motion.button key={p.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 15) * 0.03 }} whileHover={{ y: -2 }} onClick={() => onOpen(p)} className="group flex w-full items-start gap-4 rounded-xl bg-bg-2 p-5 text-left ring-1 ring-line-soft hover:ring-line">
                <Avatar user={p.author} size={34} />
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
                    {r.total > 0 && <span className={cn(r.changes ? "text-warning" : r.approved === r.total ? "text-success" : "")}>{r.approved}/{r.total} approved</span>}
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
