import { motion } from "framer-motion";
import { Check, ChevronRight, Copy, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { commit as loadCommit, commitDiff, commits as loadCommits, type RepoRef } from "../../features/bitbucket/bitbucketBrowse";
import type { BbCommit } from "../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../lib/time";
import { smallButton } from "../jira/JiraBits";
import { Skeleton } from "../ui/Breadcrumb";
import { DiffView } from "../git/DiffView";
import { Avatar } from "../git/pr/PrBits";

/** Commit history of a branch (30 per page, "Load more"). */
export function CommitsView({ repo, gitRef, onOpen }: { repo: RepoRef; gitRef: string; onOpen: (hash: string) => void }) {
  const [list, setList] = useState<BbCommit[] | null>(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setList(null);
    setPage(1);
    loadCommits(repo, gitRef, 1).then((r) => (setList(r.list), setMore(r.more)), (e) => (setError(String(e)), setList([])));
  }, [repo, gitRef]);
  const next = async () => {
    setBusy(true);
    const r = await loadCommits(repo, gitRef, page + 1).catch(() => ({ list: [], more: false }));
    setList((l) => [...(l ?? []), ...r.list]);
    setMore(r.more);
    setPage(page + 1);
    setBusy(false);
  };
  if (!list) return <div className="space-y-2">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>;
  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
      <div className="overflow-hidden rounded-xl ring-1 ring-line-soft">
        {list.map((c, i) => (
          <motion.button key={c.hash} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i, 20) * 0.01 }} onClick={() => onOpen(c.hash)} className="group flex w-full items-center gap-4 border-b border-line-soft bg-bg-2 px-5 py-3 text-left last:border-b-0 hover:bg-surface">
            <Avatar user={{ uuid: "", name: c.author, avatar: c.avatar }} size={26} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-fg">{c.message.split("\n")[0]}</span>
              <span className="mt-0.5 block truncate text-[11px] text-muted">{c.author} · {timeAgo(c.date)}</span>
            </span>
            <span className="shrink-0 font-mono text-[11px] text-faint">{c.hash.slice(0, 7)}</span>
            <ChevronRight size={14} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
          </motion.button>
        ))}
        {!list.length && !error && <div className="bg-bg-2 px-5 py-6 text-center text-[12px] text-muted">No commits.</div>}
      </div>
      {more && <button disabled={busy} onClick={() => void next()} className={smallButton}>{busy ? <Loader2 size={12} className="animate-spin" /> : null} Load more</button>}
    </div>
  );
}

/** One commit: message, author, full diff. */
export function CommitDetail({ repo, hash }: { repo: RepoRef; hash: string }) {
  const [c, setC] = useState<BbCommit | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    loadCommit(repo, hash).then(setC, () => undefined);
    commitDiff(repo, hash).then(setDiff, (e) => setDiff(`Couldn't load the diff: ${String(e)}`));
  }, [repo, hash]);
  // One DiffView per file so each gets its own syntax colours.
  const files = (diff ?? "").split(/^(?=diff --git )/m).filter((x) => x.trim());
  return (
    <div className="space-y-6">
      {c ? (
        <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <div className="selectable whitespace-pre-wrap text-[14px] font-medium leading-snug text-fg [overflow-wrap:anywhere]">{c.message}</div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-muted">
            <Avatar user={{ uuid: "", name: c.author, avatar: c.avatar }} size={20} /> {c.author} · {timeAgo(c.date)}
            <button className={`${smallButton} ml-auto`} onClick={() => void navigator.clipboard.writeText(c.hash).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)))}>
              {copied ? <Check size={11} /> : <Copy size={11} />} {c.hash.slice(0, 10)}
            </button>
          </div>
        </div>
      ) : (
        <Skeleton className="h-24 rounded-xl" />
      )}
      {diff == null ? (
        <div className="space-y-2">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-4" />)}</div>
      ) : (
        <div className="space-y-4">
          {files.map((f, i) => (
            <div key={i} className="overflow-hidden rounded-xl ring-1 ring-line-soft">
              <div className="truncate bg-bg-2 px-4 py-2 font-mono text-[11.5px] text-fg-2">{/^diff --git a\/(\S+)/.exec(f)?.[1] ?? "file"}</div>
              <DiffView diff={f} />
            </div>
          ))}
          {!files.length && <div className="text-[12px] text-muted">No textual changes.</div>}
        </div>
      )}
    </div>
  );
}
