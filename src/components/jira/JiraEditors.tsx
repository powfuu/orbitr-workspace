import { AnimatePresence, motion } from "framer-motion";
import { AtSign, Check, ChevronDown, Loader2, Plus, Send, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { addComment, assign, assignable, moveToSprint, openSprintsOf, setFields, transition, transitions, useJira, type JiraUser, type Transition } from "../../features/jira/jira";
import type { JiraIssue } from "../../features/jira/jiraParse";
import { toast } from "../../stores/toastStore";
import { hasMod } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { StatusChip, range } from "./JiraBits";

type Done = () => void;

/** Runs a Jira edit with a toast either way; returns whether it worked. */
async function edit(what: string, fn: () => Promise<unknown>, done: Done) {
  try {
    await fn();
    toast({ kind: "success", title: what });
    done();
    return true;
  } catch (e) {
    toast({ kind: "error", title: "Jira didn't accept the change", detail: String(e).replace(/^Error:\s*/, "") });
    return false;
  }
}

/** Small anchored dropdown; closes on outside click / Esc. */
function Popover({ trigger, children, open, setOpen, width = 260 }: { trigger: ReactNode; children: ReactNode; open: boolean; setOpen: (v: boolean) => void; width?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, setOpen]);
  return (
    <div ref={box} className="relative inline-block">
      {trigger}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.12 }}
            style={{ width }}
            className="absolute left-0 top-full z-30 mt-1.5 max-h-80 overflow-y-auto rounded-xl bg-bg-2 p-1 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)] ring-1 ring-line"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const item = "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-fg-2 hover:bg-surface hover:text-fg";
const Loading = () => <div className="flex justify-center py-4 text-faint"><Loader2 size={15} className="animate-spin" /></div>;

/** Status pill that opens the issue's allowed transitions. */
export function StatusMenu({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Transition[] | null>(null);
  useEffect(() => {
    if (open) transitions(issue.key).then(setList, () => setList([]));
  }, [open, issue.key]);
  const pick = async (t: Transition) => {
    setOpen(false);
    if (await confirmDialog({ title: "Change status", message: `Move ${issue.key} from "${issue.status}" to "${t.to}"?`, okLabel: t.name, danger: false }))
      await edit(`${issue.key} → ${t.to}`, () => transition(issue.key, t.id), done);
  };
  return (
    <Popover open={open} setOpen={setOpen} trigger={
      <button onClick={() => setOpen(!open)} title="Change status" className="flex items-center gap-1 rounded-full hover:opacity-85">
        <StatusChip status={issue.status} category={issue.statusCategory} />
        <ChevronDown size={13} className="text-muted" />
      </button>
    }>
      <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-faint">Move to</div>
      {!list ? <Loading /> : list.length === 0 ? <div className="px-2.5 py-3 text-[12px] text-muted">No transitions available.</div> : list.map((t) => (
        <button key={t.id} onClick={() => void pick(t)} className={item}>
          <StatusChip status={t.to} category={t.category} />
          {t.name !== t.to && <span className="truncate text-[12px] text-faint">{t.name}</span>}
        </button>
      ))}
    </Popover>
  );
}

/** Current sprint, with the board's active and upcoming sprints to move the issue into. */
export function SprintMenu({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Awaited<ReturnType<typeof openSprintsOf>> | null>(null);
  useEffect(() => {
    if (open) openSprintsOf(issue.project).then(setList, () => setList([]));
  }, [open, issue.project]);
  const now = issue.sprints[0];
  const pick = async (s: { id: number; name: string }) => {
    setOpen(false);
    if (await confirmDialog({ title: "Move to sprint", message: `Move ${issue.key} to ${s.name}?`, okLabel: "Move", danger: false }))
      await edit(`${issue.key} → ${s.name}`, () => moveToSprint(s.id, issue.key), done);
  };
  return (
    <Popover open={open} setOpen={setOpen} width={300} trigger={
      <button onClick={() => setOpen(!open)} title="Move to another sprint" className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[13px] text-fg hover:bg-surface">
        {now ? <>{now.name} <span className="text-muted">{range(now)}</span></> : <span className="text-muted">No sprint</span>}
        <ChevronDown size={13} className="text-muted" />
      </button>
    }>
      <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-faint">Move to sprint</div>
      {!list ? <Loading /> : list.length === 0 ? <div className="px-2.5 py-3 text-[12px] text-muted">No open sprints on this project's board.</div> : list.map((s) => (
        <button key={s.id} onClick={() => void pick(s)} disabled={s.id === now?.id} className={cn(item, "disabled:opacity-50")}>
          <span className={cn("size-1.5 rounded-full", s.state === "active" ? "bg-success" : "bg-faint")} />
          <span className="truncate">{s.name}</span>
          <span className="ml-auto shrink-0 text-[11.5px] text-faint">{s.id === now?.id ? "current" : `${s.start ? range({ ...s, id: s.id }) : s.state}`}</span>
        </button>
      ))}
    </Popover>
  );
}

/** Story points, edited in place (Enter or leaving the field saves). */
export function PointsInput({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [v, setV] = useState(issue.points?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setV(issue.points?.toString() ?? ""), [issue.points]);
  if (!issue.pointsField) return <span className="text-[13px] text-muted">—</span>;
  const save = async () => {
    const n = v.trim() === "" ? null : Number(v);
    if (n === issue.points || (n !== null && Number.isNaN(n))) return setV(issue.points?.toString() ?? "");
    setBusy(true);
    await edit(`${issue.key}: ${n ?? "no"} points`, () => setFields(issue.key, { [issue.pointsField]: n }), done);
    setBusy(false);
  };
  return (
    <span className="flex items-center gap-1">
      <input
        value={v}
        onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ""))}
        onBlur={() => void save()}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        placeholder="—"
        aria-label="Story points"
        className="w-14 rounded-md bg-transparent px-1.5 py-0.5 text-[13px] text-fg outline-none ring-1 ring-transparent hover:ring-line focus:bg-bg focus:ring-fg/40"
      />
      {busy && <Loader2 size={12} className="animate-spin text-faint" />}
    </span>
  );
}

/** Labels: × removes, + adds (saved right away). */
export function LabelsEditor({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const save = (labels: string[], what: string) => void edit(what, () => setFields(issue.key, { labels }), done);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {issue.labels.map((l) => (
        <span key={l} className="group flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-[12px] text-fg-2">
          {l}
          <button onClick={() => save(issue.labels.filter((x) => x !== l), `Removed label ${l}`)} title={`Remove ${l}`} className="text-faint hover:text-error">
            <X size={11} />
          </button>
        </span>
      ))}
      {adding ? (
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\s/g, "-"))}
          onBlur={() => (setAdding(false), setText(""))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) {
              save([...new Set([...issue.labels, text.trim()])], `Added label ${text.trim()}`);
              setText("");
              setAdding(false);
            } else if (e.key === "Escape") setAdding(false);
          }}
          placeholder="label"
          className="h-6 w-28 rounded-full bg-bg px-2.5 text-[12px] text-fg outline-none ring-1 ring-fg/30"
        />
      ) : (
        <button onClick={() => setAdding(true)} className="flex h-6 items-center gap-1 rounded-full px-2 text-[12px] text-muted ring-1 ring-dashed ring-line hover:text-fg">
          <Plus size={11} /> label
        </button>
      )}
    </div>
  );
}

/** Assignee with a people search (only people who can be assigned this issue). */
export function AssigneeMenu({ issue, done }: { issue: JiraIssue; done: Done }) {
  const me = useJira((s) => s.me);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [list, setList] = useState<JiraUser[] | null>(null);
  useEffect(() => {
    if (!open) return;
    setList(null);
    const t = window.setTimeout(() => assignable(issue.key, q).then(setList, () => setList([])), 200);
    return () => window.clearTimeout(t);
  }, [open, q, issue.key]);
  const pick = async (u: JiraUser | null) => {
    setOpen(false);
    const who = u ? u.name : "nobody";
    if (await confirmDialog({ title: "Assign", message: `Assign ${issue.key} to ${who}?`, okLabel: "Assign", danger: false }))
      await edit(`${issue.key} assigned to ${who}`, () => assign(issue.key, u?.accountId ?? null), done);
  };
  return (
    <Popover open={open} setOpen={setOpen} trigger={
      <button onClick={() => setOpen(!open)} title="Change assignee" className="flex max-w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[13px] text-fg hover:bg-surface">
        <span className="truncate">{issue.assignee}</span>
        <ChevronDown size={13} className="shrink-0 text-muted" />
      </button>
    }>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people…" className="mb-1 h-8 w-full rounded-lg bg-bg px-2.5 text-[13px] text-fg outline-none ring-1 ring-line focus:ring-fg/40" />
      {me && me.accountId !== issue.assigneeId && (
        <button onClick={() => void pick({ accountId: me.accountId, name: me.name })} className={item}><UserRound size={13} /> Assign to me</button>
      )}
      {!list ? <Loading /> : list.map((u) => (
        <button key={u.accountId} onClick={() => void pick(u)} className={item}>
          <span className="grid size-6 place-items-center rounded-full bg-surface-2 text-[10px] font-semibold">{u.name.charAt(0)}</span>
          <span className="truncate">{u.name}</span>
          {u.accountId === issue.assigneeId && <Check size={13} className="ml-auto text-success" />}
        </button>
      ))}
      {issue.assigneeId && <button onClick={() => void pick(null)} className={cn(item, "text-muted")}><X size={13} /> Unassign</button>}
    </Popover>
  );
}

/** New comment with @mentions (type @ and a name, pick from the list). ⌘↵ sends. */
export function CommentComposer({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [text, setText] = useState("");
  const [people, setPeople] = useState<Record<string, string>>({});
  const [mention, setMention] = useState<{ q: string; at: number } | null>(null);
  const [found, setFound] = useState<JiraUser[]>([]);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!mention) return setFound([]);
    const t = window.setTimeout(() => assignable(issue.key, mention.q).then((u) => setFound(u.slice(0, 6)), () => setFound([])), 150);
    return () => window.clearTimeout(t);
  }, [mention, issue.key]);

  const onType = (v: string, caret: number) => {
    setText(v);
    const m = /@([^\s@]{0,30})$/.exec(v.slice(0, caret));
    setMention(m ? { q: m[1]!, at: caret - m[0].length } : null);
  };
  const insert = (u: JiraUser) => {
    if (!mention) return;
    const caret = box.current?.selectionStart ?? text.length;
    const next = `${text.slice(0, mention.at)}@${u.name} ${text.slice(caret)}`;
    setText(next);
    setPeople((p) => ({ ...p, [u.name]: u.accountId }));
    setMention(null);
    requestAnimationFrame(() => box.current?.focus());
  };
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const ok = await edit("Comment posted", () => addComment(issue.key, text, people), done);
    if (ok) {
      setText("");
      setPeople({});
    }
    setSending(false);
  };

  return (
    <div className="relative mt-5 rounded-xl bg-bg ring-1 ring-line-soft focus-within:ring-fg/30">
      <textarea
        ref={box}
        value={text}
        onChange={(e) => onType(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hasMod(e)) {
            e.preventDefault();
            void send();
          } else if (e.key === "Enter" && mention && found[0]) {
            e.preventDefault();
            insert(found[0]);
          } else if (e.key === "Escape" && mention) {
            e.stopPropagation();
            setMention(null);
          }
        }}
        rows={3}
        placeholder="Write a comment… type @ to mention someone"
        className="block w-full resize-none bg-transparent px-4 pt-3 font-prose text-[14px] leading-relaxed text-fg outline-none placeholder:text-faint"
      />
      <AnimatePresence>
        {mention && found.length > 0 && (
          <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="absolute bottom-full left-3 z-20 mb-1 w-64 rounded-xl bg-bg-2 p-1 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)] ring-1 ring-line">
            {found.map((u, i) => (
              <button key={u.accountId} onMouseDown={(e) => (e.preventDefault(), insert(u))} className={cn(item, i === 0 && "bg-surface")}>
                <AtSign size={12} className="text-muted" /> {u.name}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
        <span className="text-[11.5px] text-faint">{text.trim() ? "⌘↵ to send" : "Posted to Jira as you"}</span>
        <button onClick={() => void send()} disabled={!text.trim() || sending} className="flex h-8 items-center gap-1.5 rounded-lg bg-fg px-3.5 text-[12.5px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
          {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Comment
        </button>
      </div>
    </div>
  );
}
