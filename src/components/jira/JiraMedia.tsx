import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Copy, ImageIcon, Loader2, Paperclip, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { attachmentUrl, copyImage } from "../../features/jira/jira";
import { IMAGE_REF, type JiraAttachment } from "../../features/jira/jiraParse";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

export const isImage = (a: JiraAttachment) => a.mimeType.startsWith("image/");

function useSrc(a: JiraAttachment) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (isImage(a)) attachmentUrl(a.id).then(setSrc, () => setFailed(true));
  }, [a]);
  return { src, failed };
}

export async function copyImageWithToast(key: string, a: JiraAttachment) {
  try {
    await copyImage(key, a);
    toast({ kind: "success", title: "Image copied", detail: "Paste it with ⌘V" });
  } catch (e) {
    toast({ kind: "error", title: "Couldn't copy the image", detail: String(e) });
  }
}

/** Image preview tile: click to open full screen, hover to copy. */
export function Thumb({ a, issueKey, onOpen, className }: { a: JiraAttachment; issueKey: string; onOpen: () => void; className?: string }) {
  const { src, failed } = useSrc(a);
  return (
    <div className={cn("group relative overflow-hidden rounded-lg bg-surface/50 ring-1 ring-line-soft", className)}>
      <button onClick={onOpen} title={`Open ${a.filename}`} className="grid aspect-[4/3] w-full place-items-center">
        {src ? <img src={src} alt={a.filename} draggable={false} className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" /> : failed ? <ImageIcon size={18} className="text-faint" /> : <Loader2 size={16} className="animate-spin text-faint" />}
      </button>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="min-w-0 flex-1 truncate text-[11px] text-white">{a.filename}</span>
        <button onClick={() => void copyImageWithToast(issueKey, a)} title="Copy image" className="pointer-events-auto grid size-6 place-items-center rounded bg-white/15 text-white hover:bg-white/30">
          <Copy size={12} />
        </button>
      </div>
    </div>
  );
}

export function FileRow({ a }: { a: JiraAttachment }) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-bg px-3 py-2.5 ring-1 ring-line-soft">
      <Paperclip size={14} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1 truncate text-[13px] text-fg-2">{a.filename}</span>
      <span className="font-mono text-[11px] text-faint">{Math.max(1, Math.round(a.size / 1024))} KB</span>
    </div>
  );
}

/** Full-screen image viewer: ←/→ between images, Esc to close, copy the current one. */
export function Lightbox({ images, index, issueKey, onIndex, onClose }: { images: JiraAttachment[]; index: number | null; issueKey: string; onIndex: (i: number) => void; onClose: () => void }) {
  const a = index === null ? null : images[index];
  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && index < images.length - 1) onIndex(index + 1);
      else if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, images.length, onClose, onIndex]);

  return createPortal(
    <AnimatePresence>
      {a && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="fixed inset-0 z-[96] flex flex-col bg-black/92 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <div className="flex shrink-0 items-center gap-3 px-5 py-3 text-white">
            <span className="min-w-0 flex-1 truncate text-[13px]">{a.filename}</span>
            <span className="font-mono text-[11px] text-white/50">{index! + 1} / {images.length}</span>
            <button onClick={() => void copyImageWithToast(issueKey, a)} className="flex h-8 items-center gap-1.5 rounded-md bg-white/10 px-3 text-[12px] hover:bg-white/20">
              <Copy size={13} /> Copy
            </button>
            <button onClick={onClose} title="Close (Esc)" className="grid size-8 place-items-center rounded-md hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-8" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <BigImage key={a.id} a={a} />
            {index! > 0 && <NavButton side="left" onClick={() => onIndex(index! - 1)} />}
            {index! < images.length - 1 && <NavButton side="right" onClick={() => onIndex(index! + 1)} />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function BigImage({ a }: { a: JiraAttachment }) {
  const { src } = useSrc(a);
  return src ? (
    <motion.img initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18 }} src={src} alt={a.filename} draggable={false} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
  ) : (
    <Loader2 size={22} className="animate-spin text-white/60" />
  );
}

const NavButton = ({ side, onClick }: { side: "left" | "right"; onClick: () => void }) => (
  <button onClick={onClick} className={cn("absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20", side === "left" ? "left-4" : "right-4")}>
    {side === "left" ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
  </button>
);

/**
 * Jira text (Markdown from adfToMarkdown) with its "[image: name]" references shown as previews
 * of the matching attachment.
 */
/** Text with its @mentions shown as chips. */
function withMentions(text: string, mentions: string[], k: string): ReactNode {
  if (!mentions.length) return text;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${[...new Set(mentions)].map(esc).join("|")})`, "g"));
  return parts.map((p, i) => (mentions.includes(p) ? <span key={`${k}-${i}`} className="rounded-md bg-fg px-1.5 py-px font-medium text-bg">{p}</span> : p));
}

export function RichText({ text, attachments, issueKey, onOpenImage, mentions = [] }: { text: string; attachments: JiraAttachment[]; issueKey: string; onOpenImage: (a: JiraAttachment) => void; mentions?: string[] }) {
  const parts: ReactNode[] = [];
  const pending: JiraAttachment[] = [];
  let last = 0;
  const flushImages = (k: number) => {
    if (!pending.length) return;
    const list = pending.splice(0);
    parts.push(
      <div key={`i${k}`} className="my-3 grid grid-cols-[repeat(auto-fill,minmax(170px,240px))] gap-2.5">
        {list.map((a) => <Thumb key={a.id} a={a} issueKey={issueKey} onOpen={() => onOpenImage(a)} />)}
      </div>,
    );
  };
  for (const m of text.matchAll(IMAGE_REF)) {
    const before = text.slice(last, m.index);
    if (before.trim()) {
      flushImages(m.index!);
      parts.push(<span key={`t${m.index}`}>{withMentions(before.replace(/^\n+|\n+$/g, ""), mentions, `t${m.index}`)}</span>);
    }
    const a = attachments.find((x) => x.filename === m[1]);
    if (a && isImage(a)) pending.push(a);
    else parts.push(<span key={`m${m.index}`} className="mx-0.5 rounded bg-surface px-1.5 py-0.5 text-[12px] text-muted">{m[0]}</span>);
    last = m.index! + m[0].length;
  }
  flushImages(text.length);
  const rest = text.slice(last).replace(/^\n+/, "");
  if (rest.trim()) parts.push(<span key="end">{withMentions(rest, mentions, "end")}</span>);
  return <div className="selectable whitespace-pre-wrap break-words font-prose text-[14px] leading-7 text-fg-2">{parts}</div>;
}
