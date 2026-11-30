import { motion } from "framer-motion";
import { AlertCircle, ArrowUpRight, Bot, Check, Copy, FileText, ImageIcon, Loader2, MessageSquare, Paperclip, Tag } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState, type ReactNode } from "react";
import { attachmentUrl, loadIssue, useJira } from "../../features/jira/jira";
import { issueToMarkdown, type JiraAttachment, type JiraIssue } from "../../features/jira/jiraParse";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { StatusChip } from "./JiraBits";

async function copyText(text: string, what: string) {
  await navigator.clipboard.writeText(text);
  toast({ kind: "success", title: `Copied ${what}` });
}

/** Small copy button that ticks for a moment after copying. */
function CopyButton({ text, what, label, primary }: { text: () => string; what: string; label?: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => void copyText(text(), what).then(() => (setDone(true), window.setTimeout(() => setDone(false), 1400)))}
      title={`Copy ${what}`}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-[11px] transition-colors",
        primary ? "bg-fg font-medium text-bg hover:bg-fg/85" : label ? "text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg" : "text-faint hover:bg-surface hover:text-fg",
      )}
    >
      {done ? <Check size={12} /> : primary ? <Bot size={12} /> : <Copy size={12} />}
      {label}
    </button>
  );
}

function Section({ icon: Icon, title, count, action, children }: { icon: typeof FileText; title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-7">
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] text-muted">
        <Icon size={12} /> {title}
        {count !== undefined && <span className="text-faint">{count}</span>}
        <span className="ml-auto">{action}</span>
      </div>
      {children}
    </section>
  );
}

/** Copies an image attachment to the clipboard as an image (agents accept pasted screenshots). */
async function copyImage(url: string) {
  const blob = await (await fetch(url)).blob();
  const png = blob.type === "image/png" ? blob : await toPng(blob);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  toast({ kind: "success", title: "Copied image" });
}
async function toPng(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  return c.convertToBlob({ type: "image/png" });
}

function Attachment({ a }: { a: JiraAttachment }) {
  const isImage = a.mimeType.startsWith("image/");
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (isImage) attachmentUrl(a.id).then(setSrc, () => setFailed(true));
  }, [a.id, isImage]);
  if (!isImage)
    return (
      <div className="flex items-center gap-2 rounded-lg bg-bg px-3 py-2 text-[12px] ring-1 ring-line-soft">
        <Paperclip size={13} className="text-muted" />
        <span className="min-w-0 flex-1 truncate text-fg-2">{a.filename}</span>
        <span className="font-mono text-[10.5px] text-faint">{Math.max(1, Math.round(a.size / 1024))} KB</span>
      </div>
    );
  return (
    <div className="group relative overflow-hidden rounded-lg bg-bg ring-1 ring-line-soft">
      <div className="grid aspect-video place-items-center bg-surface/40">
        {src ? <img src={src} alt={a.filename} className="size-full object-contain" draggable={false} /> : failed ? <ImageIcon size={18} className="text-faint" /> : <Loader2 size={16} className="animate-spin text-faint" />}
      </div>
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-fg-2" title={a.filename}>{a.filename}</span>
        {src && (
          <button onClick={() => void copyImage(src).catch((e) => toast({ kind: "error", title: "Couldn't copy image", detail: String(e) }))} title="Copy image" className="text-faint hover:text-fg">
            <Copy size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

const Text = ({ children }: { children: string }) => (
  <div className="selectable whitespace-pre-wrap break-words font-prose text-[13px] leading-relaxed text-fg-2">{children}</div>
);

/** One issue: fields, description, attachments and comments, everything copyable for an agent. */
export function JiraIssueDetail({ issueKey }: { issueKey: string }) {
  const [issue, setIssue] = useState<JiraIssue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const me = useJira((s) => s.me);

  useEffect(() => {
    setIssue(null);
    setError(null);
    let live = true;
    loadIssue(issueKey).then((i) => live && setIssue(i), (e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [issueKey]);

  if (error)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <AlertCircle size={20} className="mx-auto mb-2 text-error" />
          <div className="text-[13px] text-fg">Couldn't open {issueKey}</div>
          <div className="mt-1 max-w-sm text-[12px] text-muted">{error.replace(/^Error:\s*/, "")}</div>
        </div>
      </div>
    );
  if (!issue)
    return (
      <div className="space-y-3 p-7">
        {[40, 75, 55, 90, 65].map((w, i) => (
          <div key={i} className="h-3.5 animate-pulse rounded bg-surface" style={{ width: `${w}%` }} />
        ))}
      </div>
    );

  return (
    <motion.div key={issue.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }} className="px-7 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => void copyText(issue.key, issue.key)} title="Copy key" className="font-mono text-[12px] text-muted hover:text-fg">
          {issue.key}
        </button>
        <StatusChip status={issue.status} category={issue.statusCategory} />
        <span className="ml-auto flex flex-wrap gap-1.5">
          <CopyButton primary label="Copy for agent" what="issue as Markdown" text={() => issueToMarkdown(issue)} />
          <CopyButton label="key + title" what="key and title" text={() => `${issue.key}: ${issue.summary}`} />
          <button onClick={() => void openUrl(issue.url)} title="Open in Jira" className="flex h-7 items-center gap-1 rounded-md px-2.5 font-mono text-[11px] text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg">
            Jira <ArrowUpRight size={11} />
          </button>
        </span>
      </div>
      <h1 className="selectable mt-3 text-[19px] font-semibold leading-snug tracking-tight text-fg">{issue.summary}</h1>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[12px]">
        {[
          ["type", issue.type],
          ["priority", issue.priority],
          ["assignee", issue.assignee],
          ["reporter", issue.reporter],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <span key={k}>
              <span className="font-mono text-[10.5px] text-faint">{k}</span> <span className="text-fg-2">{v}</span>
            </span>
          ))}
        {issue.labels.length > 0 && (
          <span className="flex items-center gap-1">
            <Tag size={11} className="text-faint" />
            {issue.labels.map((l) => <span key={l} className="rounded-sm bg-surface px-1.5 font-mono text-[10.5px] text-fg-2">{l}</span>)}
          </span>
        )}
      </div>

      <Section icon={FileText} title="description" action={issue.description && <CopyButton what="description" text={() => issue.description} />}>
        {issue.description ? <Text>{issue.description}</Text> : <div className="text-[12px] italic text-faint">No description.</div>}
      </Section>

      {issue.attachments.length > 0 && (
        <Section icon={Paperclip} title="attachments" count={issue.attachments.length}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2.5">
            {issue.attachments.map((a) => <Attachment key={a.id} a={a} />)}
          </div>
        </Section>
      )}

      <Section icon={MessageSquare} title="comments" count={issue.comments.length}>
        {issue.comments.length === 0 ? (
          <div className="text-[12px] italic text-faint">No comments yet.</div>
        ) : (
          <div className="space-y-2.5">
            {issue.comments.map((c) => {
              const mentionsMe = !!me && c.mentions.includes(me.accountId);
              return (
                <div key={c.id} className={cn("group rounded-lg px-4 py-3 ring-1", mentionsMe ? "bg-accent-soft ring-fg/25" : "bg-bg ring-line-soft")}>
                  <div className="mb-1.5 flex items-center gap-2 text-[11.5px]">
                    <span className="grid size-5 place-items-center rounded-full bg-surface-2 font-mono text-[10px] font-semibold text-fg-2">{c.author.charAt(0)}</span>
                    <span className="font-medium text-fg">{c.author}</span>
                    {mentionsMe && <span className="rounded-sm bg-fg px-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-wide text-bg">mentions you</span>}
                    <span className="font-mono text-[10.5px] text-faint">{c.created.slice(0, 16).replace("T", " ")}</span>
                    <span className="ml-auto opacity-0 transition-opacity group-hover:opacity-100">
                      <CopyButton what="comment" text={() => `${c.author} (${c.created.slice(0, 10)}): ${c.body}`} />
                    </span>
                  </div>
                  <Text>{c.body}</Text>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </motion.div>
  );
}
