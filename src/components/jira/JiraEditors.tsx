import { AnimatePresence, motion } from "framer-motion";
import { AtSign, Check, ChevronDown, Loader2, Plus, Send, Smile, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { addComment, assign, assignable, moveToSprint, openSprintsOf, people, setFields, toggleReaction, transition, transitions, useJira, type JiraUser, type Reaction, type Transition } from "../../features/jira/jira";
import type { JiraIssue } from "../../features/jira/jiraParse";
import { toast } from "../../stores/toastStore";
import { hasMod } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { range } from "./JiraBits";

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

const dot = (category: string) => (category === "done" ? "bg-success" : category === "indeterminate" ? "bg-[#4c8ef7]" : "bg-faint");

/** Status button that opens the issue's allowed next statuses. */
export function StatusMenu({ issue, done }: { issue: JiraIssue; done: Done }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Transition[] | null>(null);
  useEffect(() => {
    if (open) transitions(issue.key).then(setList, () => setList([]));
  }, [open, issue.key]);
  const pick = async (t: Transition) => {
    setOpen(false);
    if (await confirmDialog({ title: "Change status", message: `Move ${issue.key} from "${issue.status}" to "${t.to}"?`, okLabel: `Move to ${t.to}`, danger: false }))
      await edit(`${issue.key} → ${t.to}`, () => transition(issue.key, t.id), done);
  };
  return (
    <Popover open={open} setOpen={setOpen} width={300} trigger={
      <button onClick={() => setOpen(!open)} title="Change status" className={cn("flex h-8 items-center gap-2 rounded-lg px-3 text-[13px] font-medium ring-1 transition-colors", open ? "bg-surface text-fg ring-fg/30" : "bg-bg text-fg ring-line hover:bg-surface")}>
        <span className={cn("size-2 rounded-full", dot(issue.statusCategory))} />
        {issue.status}
        <ChevronDown size={14} className={cn("text-muted transition-transform", open && "rotate-180")} />
      </button>
    }>
      <div className="flex items-center gap-2 border-b border-line-soft px-3 pb-2.5 pt-2 text-[12px] text-muted">
        <span className={cn("size-2 rounded-full", dot(issue.statusCategory))} />
        Now <span className="font-medium text-fg">{issue.status}</span>
      </div>
      <div className="px-3 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-faint">Move to</div>
      {!list ? <Loading /> : list.length === 0 ? <div className="px-3 py-3 text-[12.5px] text-muted">No other status is available from here.</div> : list.filter((t) => t.to !== issue.status).map((t) => (
        <button key={t.id} onClick={() => void pick(t)} className="group flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left hover:bg-surface">
          <span className={cn("size-2 shrink-0 rounded-full", dot(t.category))} />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-fg">{t.to}</span>
            {t.name !== t.to && <span className="block text-[11.5px] text-faint">{t.name}</span>}
          </span>
          <ChevronDown size={13} className="-rotate-90 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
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

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase();

/** People already on the issue (assignee, reporter, commenters): the first @ suggestions. */
function issuePeople(issue: JiraIssue): JiraUser[] {
  const out = new Map<string, string>();
  if (issue.assigneeId) out.set(issue.assigneeId, issue.assignee);
  for (const c of [...issue.comments].reverse()) if (c.authorId) out.set(c.authorId, c.author);
  return [...out].map(([accountId, name]) => ({ accountId, name }));
}

/** New comment with @mentions (type @ and a name, ↑↓ and ↵ to pick). ⌘↵ sends. */
export function CommentComposer({ issue, done }: { issue: JiraIssue; done: Done }) {
  const me = useJira((s) => s.me);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [mention, setMention] = useState<{ q: string; at: number } | null>(null);
  const [found, setFound] = useState<JiraUser[]>([]);
  const [active, setActive] = useState(0);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!mention) return setFound([]);
    setActive(0);
    const local = issuePeople(issue).filter((u) => u.name.toLowerCase().includes(mention.q.toLowerCase()));
    if (mention.q.length < 2) return setFound(local);
    const t = window.setTimeout(() => {
      people(mention.q).then((r) => setFound([...local, ...r.filter((u) => !local.some((l) => l.accountId === u.accountId))].slice(0, 8)), () => setFound(local));
    }, 180);
    return () => window.clearTimeout(t);
  }, [mention, issue]);

  // Grows with the text (up to ~12 lines).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text]);

  const onType = (v: string, caret: number) => {
    setText(v);
    const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(v.slice(0, caret));
    setMention(m ? { q: m[1]!, at: caret - m[1]!.length - 1 } : null);
  };
  const insert = (u: JiraUser) => {
    if (!mention) return;
    const caret = box.current?.selectionStart ?? text.length;
    setText(`${text.slice(0, mention.at)}@${u.name} ${text.slice(caret)}`);
    setPicked((p) => ({ ...p, [u.name]: u.accountId }));
    setMention(null);
    requestAnimationFrame(() => box.current?.focus());
  };
  const startMention = () => {
    const el = box.current;
    const caret = el?.selectionStart ?? text.length;
    const pre = text.slice(0, caret);
    const add = pre && !/\s$/.test(pre) ? " @" : "@";
    const v = pre + add + text.slice(caret);
    setText(v);
    setMention({ q: "", at: caret + add.length - 1 });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret + add.length, caret + add.length);
    });
  };
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const ok = await edit("Comment posted", () => addComment(issue.key, text, picked), done);
    if (ok) {
      setText("");
      setPicked({});
    }
    setSending(false);
  };
  const chosen = Object.keys(picked).filter((n) => text.includes(`@${n}`));

  return (
    <div className="flex gap-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-[11px] font-semibold text-bg">{me ? initials(me.name) : "?"}</span>
      <div className="relative min-w-0 flex-1 rounded-xl bg-bg ring-1 ring-line transition-shadow focus-within:ring-fg/40 focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-fg)_6%,transparent)]">
        <textarea
          ref={box}
          value={text}
          onChange={(e) => onType(e.target.value, e.target.selectionStart)}
          onKeyDown={(e) => {
            if (mention && found.length) {
              if (e.key === "ArrowDown") return e.preventDefault(), setActive((a) => (a + 1) % found.length);
              if (e.key === "ArrowUp") return e.preventDefault(), setActive((a) => (a - 1 + found.length) % found.length);
              if (e.key === "Enter" || e.key === "Tab") return e.preventDefault(), insert(found[active]!);
            }
            if (e.key === "Escape" && mention) return e.stopPropagation(), setMention(null);
            if (e.key === "Enter" && hasMod(e)) return e.preventDefault(), void send();
          }}
          rows={2}
          placeholder="Add a comment…"
          className="block min-h-[64px] w-full resize-none bg-transparent px-4 pt-3.5 font-prose text-[14px] leading-relaxed text-fg outline-none placeholder:text-faint"
        />
        <AnimatePresence>
          {mention && found.length > 0 && (
            <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.14 }} className="absolute left-2 top-full z-20 mt-2 w-80 overflow-hidden rounded-xl bg-bg-2 shadow-[0_20px_56px_-12px_rgba(0,0,0,0.75)] ring-1 ring-line">
              <div className="border-b border-line-soft px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-faint">{mention.q ? `People matching “${mention.q}”` : "People on this issue"}</div>
              <div className="p-1">
                {found.map((u, i) => (
                  <button key={u.accountId} onMouseEnter={() => setActive(i)} onMouseDown={(e) => (e.preventDefault(), insert(u))} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left", i === active ? "bg-fg text-bg" : "text-fg-2")}>
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold", i === active ? "bg-bg text-fg" : "bg-surface-2 text-fg-2")}>{initials(u.name)}</span>
                    <span className="truncate text-[13px] font-medium">{u.name}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {chosen.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3.5 pb-1">
            {chosen.map((n) => <span key={n} className="flex items-center gap-1 rounded-full bg-fg px-2 py-0.5 text-[11.5px] font-medium text-bg"><AtSign size={11} /> {n}</span>)}
          </div>
        )}
        <div className="flex items-center gap-2 border-t border-line-soft px-2.5 py-2">
          <button onClick={startMention} title="Mention someone" className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-muted hover:bg-surface hover:text-fg">
            <AtSign size={13} /> Mention
          </button>
          <span className="ml-auto text-[11.5px] text-faint">{text.trim() ? "⌘↵ to send" : "Posted to Jira as you"}</span>
          <button onClick={() => void send()} disabled={!text.trim() || sending} className="flex h-8 items-center gap-1.5 rounded-lg bg-fg px-3.5 text-[12.5px] font-medium text-bg transition hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Comment
          </button>
        </div>
      </div>
    </div>
  );
}

const QUICK = ["1f44d", "1f44e", "1f525", "1f60d", "1f602", "1f622"];
const emoji = (id: string) => {
  try {
    return String.fromCodePoint(...id.split("-").map((h) => parseInt(h, 16)));
  } catch {
    return "❔";
  }
};

/** Reaction pills under a comment (click to toggle yours) and a picker for Jira's quick reactions. */
export function Reactions({ issue, commentId, list, onChange }: { issue: JiraIssue; commentId: string; list: Reaction[]; onChange: (r: Reaction[]) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const toggle = async (emojiId: string) => {
    setOpen(false);
    const mine = list.find((r) => r.emojiId === emojiId)?.reacted ?? false;
    // Optimistic: show it right away, put it back if Jira refuses.
    const before = list;
    const next = mine
      ? list.map((r) => (r.emojiId === emojiId ? { ...r, count: r.count - 1, reacted: false } : r)).filter((r) => r.count > 0)
      : list.some((r) => r.emojiId === emojiId)
        ? list.map((r) => (r.emojiId === emojiId ? { ...r, count: r.count + 1, reacted: true } : r))
        : [...list, { emojiId, count: 1, reacted: true }];
    onChange(next);
    setBusy(emojiId);
    try {
      const fresh = await toggleReaction(issue, commentId, emojiId, !mine);
      if (fresh.length || mine) onChange(fresh);
    } catch (e) {
      onChange(before);
      toast({ kind: "error", title: "Jira didn't accept the reaction", detail: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      {list.map((r) => (
        <button
          key={r.emojiId}
          onClick={() => void toggle(r.emojiId)}
          disabled={busy === r.emojiId}
          title={r.reacted ? "Remove your reaction" : "React"}
          className={cn("flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] ring-1 transition", r.reacted ? "bg-fg/10 font-medium text-fg ring-fg/40" : "text-fg-2 ring-line hover:bg-surface")}
        >
          <span className="text-[15px] leading-none">{emoji(r.emojiId)}</span>
          {r.count}
        </button>
      ))}
      <Popover open={open} setOpen={setOpen} width={232} trigger={
        <button onClick={() => setOpen(!open)} title="Add reaction" className="flex h-7 items-center gap-1 rounded-full px-2 text-[12px] text-muted ring-1 ring-line hover:bg-surface hover:text-fg">
          <Smile size={14} /> <Plus size={11} />
        </button>
      }>
        <div className="flex justify-between p-1">
          {QUICK.map((id) => (
            <button key={id} onClick={() => void toggle(id)} className="grid size-9 place-items-center rounded-lg text-[20px] transition-transform hover:scale-110 hover:bg-surface">
              {emoji(id)}
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}
