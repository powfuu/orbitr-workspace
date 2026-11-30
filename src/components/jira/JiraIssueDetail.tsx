import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, ArrowLeft, ArrowUpRight, Bot, Check, ChevronDown, Copy, FileText, Loader2, MessageSquare, Paperclip, RefreshCw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { copyForAgent, loadIssue, loadReactions, useJira, type Reaction } from "../../features/jira/jira";
import type { JiraAttachment, JiraIssue } from "../../features/jira/jiraParse";
import { toast } from "../../stores/toastStore";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { EmptyState, smallButton } from "./JiraBits";
import { AssigneeMenu, CommentComposer, LabelsEditor, PointsInput, Reactions, SprintMenu, StatusMenu } from "./JiraEditors";
import { FileRow, Lightbox, RichText, Thumb, isImage } from "./JiraMedia";

const SHOWN_ATTACHMENTS = 4;

/** Button that runs a copy and ticks for a moment. */
function CopyAction({ run, label, icon: Icon = Copy, primary, title }: { run: () => Promise<unknown>; label?: string; icon?: typeof Copy; primary?: boolean; title: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const go = async () => {
    setState("busy");
    try {
      await run();
      setState("done");
      window.setTimeout(() => setState("idle"), 1500);
    } catch (e) {
      setState("idle");
      toast({ kind: "error", title: "Couldn't copy", detail: String(e) });
    }
  };
  return (
    <button
      onClick={() => void go()}
      title={title}
      disabled={state === "busy"}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12px] transition-colors",
        primary ? "bg-fg font-medium text-bg hover:bg-fg/85" : label ? "text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg" : "px-2 text-faint hover:bg-surface hover:text-fg",
      )}
    >
      {state === "busy" ? <Loader2 size={13} className="animate-spin" /> : state === "done" ? <Check size={13} /> : <Icon size={13} />}
      {label}
    </button>
  );
}

function Block({ icon: Icon, title, count, action, children }: { icon: typeof FileText; title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center gap-2 border-b border-line-soft pb-2">
        <Icon size={14} className="text-muted" />
        <h2 className="text-[13px] font-semibold text-fg">{title}</h2>
        {count !== undefined && <span className="rounded-full bg-surface-2 px-2 font-mono text-[10.5px] text-muted">{count}</span>}
        <span className="ml-auto">{action}</span>
      </div>
      {children}
    </section>
  );
}

const Prop = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
    <dt className="w-28 shrink-0 text-[12px] text-muted">{label}</dt>
    <dd className="min-w-0 flex-1">{children}</dd>
  </div>
);

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase();

/** One issue as a full page: back, actions, fields, description, attachments, comments. */
export function JiraIssueDetail({ issueKey, onBack }: { issueKey: string; onBack: () => void }) {
  const [issue, setIssue] = useState<JiraIssue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // After an edit: refetch quietly (no skeleton) so the page reflects Jira.
  const [reactions, setReactions] = useState<Record<string, Reaction[]>>({});
  useEffect(() => {
    if (issue) loadReactions(issue).then(setReactions, () => setReactions({}));
  }, [issue]);
  const reload = useCallback(() => void loadIssue(issueKey).then(setIssue, () => undefined), [issueKey]);
  const [allFiles, setAllFiles] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const me = useJira((s) => s.me);

  useEffect(() => {
    setIssue(null);
    setError(null);
    let live = true;
    loadIssue(issueKey).then((i) => live && setIssue(i), (e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [issueKey, nonce]);

  const images = useMemo(() => issue?.attachments.filter(isImage) ?? [], [issue]);
  const files = useMemo(() => issue?.attachments.filter((a) => !isImage(a)) ?? [], [issue]);
  const openImage = useCallback((a: JiraAttachment) => setViewing(images.findIndex((x) => x.id === a.id)), [images]);
  const closeViewer = useCallback(() => setViewing(null), []);

  // Esc goes back to the list (the viewer handles its own Esc first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && viewing === null && !(e.target as HTMLElement).closest("input, textarea")) onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, viewing]);

  const top = (
    <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line-soft bg-bg-2/90 px-6 py-2.5 backdrop-blur">
      <button onClick={onBack} title="Back (Esc)" className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] text-fg-2 hover:bg-surface hover:text-fg">
        <ArrowLeft size={14} /> Jira
      </button>
      <span className="text-faint">/</span>
      <span className="font-mono text-[12.5px] text-fg">{issueKey}</span>
      {issue && (
        <span className="ml-auto flex flex-wrap gap-1.5">
          <CopyAction
            primary
            icon={Bot}
            label="Copy for agent"
            title="Whole issue as Markdown; attachments are saved locally and linked by path"
            run={async () => {
              const n = await copyForAgent(issue);
              toast({ kind: "success", title: "Copied for your agent", detail: n ? `${n} attachment${n === 1 ? "" : "s"} linked as local files` : undefined });
            }}
          />
          <CopyAction label="Key + title" title="Copy key and title" run={() => navigator.clipboard.writeText(`${issue.key}: ${issue.summary}`)} />
          <button onClick={() => void openUrl(issue.url)} className={cn(smallButton, "h-8 text-[12px]")} title="Open in Jira">
            Jira <ArrowUpRight size={12} />
          </button>
        </span>
      )}
    </div>
  );

  if (error)
    return (
      <div className="h-full overflow-y-auto">
        {top}
        <EmptyState icon={AlertCircle} tone="error" title={`Couldn't open ${issueKey}`} actions={<button onClick={() => setNonce((n) => n + 1)} className={smallButton}><RefreshCw size={12} /> retry</button>}>
          {error.replace(/^Error:\s*/, "")}
        </EmptyState>
      </div>
    );

  return (
    <div className="h-full overflow-y-auto">
      {top}
      {!issue ? (
        <div className="mx-auto max-w-3xl space-y-3 px-8 py-10">
          {[30, 85, 60, 95, 70, 50].map((w, i) => <div key={i} className="h-4 animate-pulse rounded bg-surface" style={{ width: `${w}%` }} />)}
        </div>
      ) : (
        <motion.article initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }} className="mx-auto max-w-3xl px-8 pb-16 pt-8">
          <div className="flex flex-wrap items-center gap-2">
            <StatusMenu issue={issue} done={reload} />
          </div>
          <h1 className="selectable mt-3 font-prose text-[24px] font-semibold leading-tight tracking-tight text-fg">{issue.summary}</h1>

          {/* Properties: one per row, label left, value never cut off. */}
          <dl className="mt-6 divide-y divide-line-soft rounded-xl bg-bg ring-1 ring-line-soft">
            <Prop label="Assignee"><AssigneeMenu issue={issue} done={reload} /></Prop>
            <Prop label="Sprint">
              <span className="flex flex-wrap items-center gap-2">
                <SprintMenu issue={issue} done={reload} />
                {issue.sprints[0]?.state === "active" && <span className="rounded-full bg-success/15 px-2 py-px text-[11px] text-success">current</span>}
                {issue.sprints.length > 1 && <span className="text-[12px] text-faint">carried over from {issue.sprints.slice(1).map((x) => x.name).join(", ")}</span>}
              </span>
            </Prop>
            <Prop label="Story points"><PointsInput issue={issue} done={reload} /></Prop>
            <Prop label="Labels"><LabelsEditor issue={issue} done={reload} /></Prop>
            <Prop label="Type"><span className="px-1.5 text-[13px] text-fg">{issue.type || "—"}</span></Prop>
            <Prop label="Priority"><span className="px-1.5 text-[13px] text-fg">{issue.priority || "—"}</span></Prop>
            <Prop label="Reporter"><span className="px-1.5 text-[13px] text-fg">{issue.reporter || "—"}</span></Prop>
          </dl>

          <Block icon={FileText} title="Description" action={issue.description && <CopyAction title="Copy description" run={() => navigator.clipboard.writeText(issue.description)} />}>
            {issue.description ? <RichText text={issue.description} attachments={issue.attachments} issueKey={issue.key} onOpenImage={openImage} /> : <p className="text-[13px] italic text-faint">No description.</p>}
          </Block>

          {issue.attachments.length > 0 && (
            <Block icon={Paperclip} title="Attachments" count={issue.attachments.length}>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
                <AnimatePresence initial={false}>
                  {images.slice(0, allFiles ? undefined : SHOWN_ATTACHMENTS).map((a) => (
                    <motion.div key={a.id} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.18 }}>
                      <Thumb a={a} issueKey={issue.key} onOpen={() => openImage(a)} />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
              {files.length > 0 && (allFiles || images.length < SHOWN_ATTACHMENTS) && (
                <div className="mt-2.5 space-y-1.5">{files.map((a) => <FileRow key={a.id} a={a} />)}</div>
              )}
              {issue.attachments.length > SHOWN_ATTACHMENTS && (
                <button onClick={() => setAllFiles((v) => !v)} className="mx-auto mt-3 flex items-center gap-1 rounded-full px-3 py-1 text-[12px] text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg">
                  <motion.span animate={{ rotate: allFiles ? 180 : 0 }}><ChevronDown size={13} /></motion.span>
                  {allFiles ? "Show less" : `Show all ${issue.attachments.length}`}
                </button>
              )}
            </Block>
          )}

          <Block icon={MessageSquare} title="Comments" count={issue.comments.length}>
            {/* Newest first, so the box to reply sits on top. */}
            <div className="mb-6"><CommentComposer issue={issue} done={reload} /></div>
            {issue.comments.length === 0 ? (
              <p className="text-[13px] italic text-faint">No comments yet.</p>
            ) : (
              <ol className="space-y-5">
                {[...issue.comments].reverse().map((c) => {
                  // Same dark card for everyone; a small tag marks mentions of you.
                  const mentionsMe = !!me && c.mentions.includes(me.accountId);
                  return (
                    <li key={c.id} className="group flex gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-fg-2">{initials(c.author)}</span>
                      <div className="min-w-0 flex-1 rounded-xl bg-bg px-4 py-3 ring-1 ring-line-soft">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold text-fg">{c.author}</span>
                          <span className="text-[11.5px] text-faint" title={c.created}>{timeAgo(Date.parse(c.created))}</span>
                          {mentionsMe && <span className="rounded-full bg-fg px-2 py-px text-[10px] font-semibold text-bg">mentions you</span>}
                          <span className="ml-auto opacity-0 transition-opacity group-hover:opacity-100">
                            <CopyAction title="Copy comment" run={() => navigator.clipboard.writeText(`${c.author} (${c.created.slice(0, 10)}): ${c.body}`)} />
                          </span>
                        </div>
                        <RichText text={c.body} attachments={issue.attachments} issueKey={issue.key} onOpenImage={openImage} mentions={c.mentionNames} />
                        <Reactions issue={issue} commentId={c.id} list={reactions[c.id] ?? []} onChange={(l) => setReactions((m) => ({ ...m, [c.id]: l }))} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Block>
        </motion.article>
      )}
      {issue && <Lightbox images={images} index={viewing} issueKey={issue.key} onIndex={setViewing} onClose={closeViewer} />}
    </div>
  );
}
