import { motion } from "framer-motion";
import { ArrowRight, ArrowUpRight, Check, CircleAlert, CircleCheck, CircleX, Copy, FileCode2, GitMerge, Loader2, MessageSquare, Reply, Send, ThumbsUp, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useState } from "react";
import { approve, comment, decline, getPr, merge, prChecks, prComments, prDiff, prFiles, requestChanges, useBitbucket, type Repo } from "../../../features/bitbucket/bitbucket";
import { reviewSummary, type BbCheck, type BbComment, type BbFile, type BbPr } from "../../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../../lib/time";
import { cn } from "../../../lib/cn";
import { confirmDialog } from "../../ui/ConfirmDialog";
import { Select } from "../../ui/Select";
import { smallButton } from "../../jira/JiraBits";
import { DiffView } from "../DiffView";
import { Skeleton } from "../../ui/Breadcrumb";
import { Avatar, PrStateChip } from "./PrBits";

type Tab = "conversation" | "files";

/** One pull request: header, reviewers, checks, actions, conversation and changed files. */
export function PrDetail({ repo, id, onChanged, onLoaded }: { repo: Repo; id: number; onChanged: () => void; onLoaded?: (title: string) => void }) {
  const me = useBitbucket((s) => s.me);
  const [pr, setPr] = useState<BbPr | null>(null);
  const [comments, setComments] = useState<BbComment[] | null>(null);
  const [files, setFiles] = useState<BbFile[] | null>(null);
  const [checks, setChecks] = useState<BbCheck[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("conversation");
  const [merging, setMerging] = useState(false);

  const load = useCallback(() => {
    getPr(repo, id).then((p) => (setPr(p), onLoaded?.(p.title)), (e) => setError(String(e)));
    prComments(repo, id).then(setComments, () => setComments([]));
    prFiles(repo, id).then(setFiles, () => setFiles([]));
    prChecks(repo, id).then(setChecks, () => setChecks([]));
  }, [repo, id]);
  useEffect(load, [load]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      load();
      onChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  if (!pr)
    return error ? (
      <div className="mx-auto max-w-4xl px-8 py-10"><div className="rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div></div>
    ) : (
      <DetailSkeleton />
    );

  const mine = pr.reviewers.find((r) => r.uuid === me?.uuid);
  const approved = mine?.state === "approved";
  const changes = mine?.state === "changes";
  const isAuthor = pr.author.uuid === me?.uuid;
  const sum = reviewSummary(pr.reviewers);
  const open = pr.state === "OPEN";

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-10">
      {/* Header */}
      <div className="flex items-center gap-2">
        <PrStateChip state={pr.state} draft={pr.draft} />
        <span className="font-mono text-[12px] text-faint">#{pr.id}</span>
        <div className="ml-auto flex gap-1.5">
          <button className={smallButton} onClick={() => void navigator.clipboard.writeText(pr.url)} title="Copy link"><Copy size={11} /></button>
          <button className={smallButton} onClick={() => void openUrl(pr.url)}>Bitbucket <ArrowUpRight size={11} /></button>
        </div>
      </div>
      <h1 className="selectable mb-3 mt-3 text-[21px] font-semibold leading-snug text-fg [overflow-wrap:anywhere]">{pr.title}</h1>
      <div className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted">
        <span className="flex items-center gap-1.5"><Avatar user={pr.author} size={18} /> <span className="text-fg-2">{pr.author.name}</span></span>
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 font-mono text-[11.5px]">
          <span className="max-w-full truncate rounded bg-surface px-2 py-0.5 text-fg-2 ring-1 ring-line-soft" title={pr.source}>{pr.source}</span>
          <ArrowRight size={11} className="shrink-0" />
          <span className="max-w-full truncate rounded bg-surface px-2 py-0.5 text-fg-2 ring-1 ring-line-soft" title={pr.destination}>{pr.destination}</span>
        </span>
        <span>opened {timeAgo(pr.created)} · updated {timeAgo(pr.updated)}</span>
      </div>

      {/* Reviewers + checks */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <div className="mb-3.5 flex items-center justify-between font-mono text-[11px] text-faint">
            <span>reviewers</span>
            <span className={cn(sum.changes ? "text-warning" : sum.total && sum.approved === sum.total ? "text-success" : "")}>{sum.approved}/{sum.total} approved</span>
          </div>
          <div className="space-y-2.5">
            {pr.reviewers.map((r) => (
              <div key={r.uuid} className="flex items-center gap-2.5">
                <Avatar user={r} size={24} state={r.state} />
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-2">{r.name}{!r.reviewer && <span className="text-faint"> · participant</span>}</span>
                <span className={cn("font-mono text-[10.5px]", r.state === "approved" ? "text-success" : r.state === "changes" ? "text-warning" : "text-faint")}>
                  {r.state === "approved" ? "approved" : r.state === "changes" ? "changes requested" : "pending"}
                </span>
              </div>
            ))}
            {!pr.reviewers.length && <div className="text-[12px] text-muted">No reviewers.</div>}
          </div>
        </div>
        <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <div className="mb-3.5 font-mono text-[11px] text-faint">checks</div>
          <div className="space-y-2.5">
            {checks.map((c, i) => {
              const Icon = c.state === "success" ? CircleCheck : c.state === "failed" ? CircleX : c.state === "running" ? Loader2 : CircleAlert;
              return (
                <button key={i} onClick={() => c.url && void openUrl(c.url)} className="flex w-full items-center gap-2 text-left text-[12.5px] text-fg-2 hover:text-fg">
                  <Icon size={14} className={cn(c.state === "success" ? "text-success" : c.state === "failed" ? "text-error" : c.state === "running" ? "animate-spin text-[#4c8ef7]" : "text-muted")} />
                  <span className="truncate">{c.name}</span>
                  {c.url && <ArrowUpRight size={11} className="ml-auto shrink-0 text-faint" />}
                </button>
              );
            })}
            {!checks.length && <div className="text-[12px] text-muted">No builds reported.</div>}
            {pr.tasks > 0 && <div className="pt-1 text-[12px] text-warning">{pr.tasks} open task{pr.tasks === 1 ? "" : "s"}</div>}
          </div>
        </div>
      </div>

      {/* Actions */}
      {open && (
        <div className="mb-8 flex flex-wrap items-center gap-2">
          {!isAuthor && (
            <>
              <motion.button whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => void act("approve", () => approve(repo, id, !approved))} className={cn("flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium ring-1", approved ? "bg-success/15 text-success ring-success/40" : "text-fg-2 ring-line hover:bg-surface")}>
                {busy === "approve" ? <Loader2 size={13} className="animate-spin" /> : <ThumbsUp size={13} />} {approved ? "Approved" : "Approve"}
              </motion.button>
              <motion.button whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => void act("changes", () => requestChanges(repo, id, !changes))} className={cn("flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] ring-1", changes ? "bg-warning/15 text-warning ring-warning/40" : "text-fg-2 ring-line hover:bg-surface")}>
                {busy === "changes" ? <Loader2 size={13} className="animate-spin" /> : <CircleAlert size={13} />} {changes ? "Changes requested" : "Request changes"}
              </motion.button>
            </>
          )}
          <motion.button whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => setMerging(true)} className="flex h-8 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85">
            <GitMerge size={13} /> Merge
          </motion.button>
          <button
            disabled={!!busy}
            onClick={() => void confirmDialog({ title: `Decline #${pr.id}`, message: `Decline "${pr.title}"? It can't be reopened in Bitbucket.`, okLabel: "Decline" }).then((ok) => void (ok && act("decline", () => decline(repo, id))))}
            className="ml-auto flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] text-error ring-1 ring-error/30 hover:bg-error/10"
          >
            <X size={13} /> Decline
          </button>
        </div>
      )}
      {merging && <MergeBox pr={pr} busy={busy === "merge"} onCancel={() => setMerging(false)} onMerge={(s, close) => void act("merge", () => merge(repo, id, s, close)).then(() => setMerging(false))} />}
      {error && <div className="mb-4 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}

      {/* Tabs */}
      <div className="mb-6 flex gap-1 border-b border-line-soft">
        {([["conversation", `Conversation${comments ? ` ${comments.reduce((n, c) => n + 1 + c.replies.length, 0)}` : ""}`], ["files", `Files${files ? ` ${files.length}` : ""}`]] as const).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} className={cn("relative h-8 px-2.5 font-mono text-[11.5px]", tab === t ? "text-fg" : "text-muted hover:text-fg-2")}>
            {label}
            {tab === t && <motion.span layoutId={`pr-tab-${id}`} className="absolute inset-x-1 bottom-0 h-[2px] bg-accent" />}
          </button>
        ))}
      </div>

      {tab === "conversation" ? (
        <Conversation pr={pr} comments={comments} onPost={(text, parent) => act("comment", () => comment(repo, id, text, parent))} busy={busy === "comment"} />
      ) : (
        <Files repo={repo} id={id} files={files} />
      )}
    </div>
  );
}

function MergeBox({ pr, busy, onCancel, onMerge }: { pr: BbPr; busy: boolean; onCancel: () => void; onMerge: (s: "merge_commit" | "squash" | "fast_forward", close: boolean) => void }) {
  const [strategy, setStrategy] = useState<"merge_commit" | "squash" | "fast_forward">("merge_commit");
  const [close, setClose] = useState(false);
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mb-5 rounded-xl bg-bg-2 p-4 ring-1 ring-line">
      <div className="mb-3 text-[13px] font-medium text-fg">Merge <span className="font-mono">{pr.source}</span> into <span className="font-mono">{pr.destination}</span></div>
      <div className="flex flex-wrap items-center gap-3">
        <Select
          ariaLabel="Merge strategy"
          value={strategy}
          onChange={setStrategy}
          options={[
            { value: "merge_commit", label: "Merge commit" },
            { value: "squash", label: "Squash" },
            { value: "fast_forward", label: "Fast forward" },
          ]}
          className="w-44"
        />
        <label className="flex items-center gap-2 text-[12px] text-fg-2"><input type="checkbox" checked={close} onChange={(e) => setClose(e.target.checked)} className="accent-fg" /> Close source branch</label>
        <div className="ml-auto flex gap-2">
          <button onClick={onCancel} className={smallButton}>Cancel</button>
          <button disabled={busy} onClick={() => onMerge(strategy, close)} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Confirm merge
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function Composer({ onPost, busy, placeholder, autoFocus, onCancel }: { onPost: (t: string) => Promise<unknown>; busy: boolean; placeholder: string; autoFocus?: boolean; onCancel?: () => void }) {
  const [text, setText] = useState("");
  const send = () => text.trim() && void onPost(text.trim()).then(() => setText(""));
  return (
    <div className="rounded-xl bg-bg-2 ring-1 ring-line focus-within:ring-fg/30">
      <textarea
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.preventDefault(), send());
          if (e.key === "Escape" && onCancel) onCancel();
        }}
        placeholder={placeholder}
        rows={3}
        className="block w-full resize-y bg-transparent px-3.5 py-3 text-[13px] leading-relaxed text-fg outline-none placeholder:text-faint"
      />
      <div className="flex items-center gap-2 border-t border-line-soft px-3 py-2">
        <span className="text-[10.5px] text-faint">Markdown · ⌘↵ to send</span>
        <div className="ml-auto flex gap-1.5">
          {onCancel && <button onClick={onCancel} className={smallButton}>Cancel</button>}
          <button disabled={!text.trim() || busy} onClick={send} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Comment
          </button>
        </div>
      </div>
    </div>
  );
}

function Conversation({ pr, comments, onPost, busy }: { pr: BbPr; comments: BbComment[] | null; onPost: (t: string, parent?: number) => Promise<unknown>; busy: boolean }) {
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const One = ({ c, depth }: { c: BbComment; depth: number }) => (
    <div className={cn(depth > 0 && "ml-8 mt-3 border-l border-line-soft pl-4")}>
      <div className="flex items-center gap-2">
        <Avatar user={c.author} size={22} />
        <span className="truncate text-[12.5px] font-medium text-fg">{c.author.name}</span>
        <span className="text-[11px] text-faint">{timeAgo(c.at)}</span>
        {c.inline && <span className="flex items-center gap-1 rounded bg-surface px-1.5 font-mono text-[10.5px] text-muted ring-1 ring-line-soft"><FileCode2 size={10} /> {c.inline.path.split("/").pop()}{c.inline.line ? `:${c.inline.line}` : ""}</span>}
        {depth === 0 && <button onClick={() => setReplyTo(replyTo === c.id ? null : c.id)} className="ml-auto flex items-center gap-1 text-[11px] text-faint hover:text-fg"><Reply size={11} /> Reply</button>}
      </div>
      <div className="selectable mt-2 whitespace-pre-wrap pl-[30px] [overflow-wrap:anywhere] text-[13px] leading-relaxed text-fg-2">{c.body}</div>
      {c.replies.map((r) => <One key={r.id} c={r} depth={depth + 1} />)}
      {replyTo === c.id && (
        <div className="ml-8 mt-3">
          <Composer autoFocus placeholder={`Reply to ${c.author.name}…`} busy={busy} onCancel={() => setReplyTo(null)} onPost={(t) => onPost(t, c.id).then(() => setReplyTo(null))} />
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-6">
      {pr.description.trim() && (
        <div className="rounded-xl bg-bg-2 p-4 ring-1 ring-line-soft">
          <div className="mb-2 font-mono text-[11px] text-faint">description</div>
          <div className="selectable whitespace-pre-wrap text-[13px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{pr.description}</div>
        </div>
      )}
      <Composer placeholder="Leave a comment…" busy={busy} onPost={(t) => onPost(t)} />
      {!comments && <Loader2 size={16} className="animate-spin text-muted" />}
      {comments?.length === 0 && <div className="flex items-center gap-2 text-[12px] text-muted"><MessageSquare size={13} /> No comments yet.</div>}
      {comments?.map((c) => (
        <motion.div key={c.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <One c={c} depth={0} />
        </motion.div>
      ))}
    </div>
  );
}


function Files({ repo, id, files }: { repo: Repo; id: number; files: BbFile[] | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDiff(null);
    prDiff(repo, id, open).then(setDiff, (e) => setDiff(`Couldn't load the diff: ${String(e)}`));
  }, [repo, id, open]);
  if (!files) return <Loader2 size={16} className="animate-spin text-muted" />;
  const tone = { added: "text-success", removed: "text-error", renamed: "text-fg-2", modified: "text-warning" };
  return (
    <div className="overflow-hidden rounded-xl ring-1 ring-line-soft">
      {files.map((f) => (
        <div key={f.path} className="border-b border-line-soft last:border-b-0">
          <button onClick={() => setOpen(open === f.path ? null : f.path)} className={cn("flex w-full items-center gap-3 bg-bg-2 px-4 py-2 text-left hover:bg-surface", open === f.path && "bg-surface")}>
            <span className={cn("w-3 font-mono text-[11px] font-bold", tone[f.status])}>{f.status[0]!.toUpperCase()}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg-2" title={f.path}>
              {f.old && <span className="text-faint">{f.old} → </span>}
              {f.path}
            </span>
            <span className="font-mono text-[11px] text-success">+{f.added}</span>
            <span className="font-mono text-[11px] text-error">−{f.removed}</span>
          </button>
          {open === f.path && (diff == null ? <div className="grid place-items-center py-6"><Loader2 size={14} className="animate-spin text-muted" /></div> : <div className="max-h-[520px] overflow-auto"><DiffView diff={diff} /></div>)}
        </div>
      ))}
      {!files.length && <div className="bg-bg-2 px-4 py-6 text-center text-[12px] text-muted">No file changes.</div>}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-8 py-10">
      <Skeleton className="h-6 w-20 rounded-full" />
      <Skeleton className="h-7 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-36 rounded-xl" />
        <Skeleton className="h-36 rounded-xl" />
      </div>
      <Skeleton className="h-9 w-72" />
      <Skeleton className="h-28 rounded-xl" />
      <Skeleton className="h-20 rounded-xl" />
    </div>
  );
}
