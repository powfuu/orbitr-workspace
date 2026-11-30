import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowUpRight, CalendarDays, Clock, Copy, Inbox, Loader2, Lock, Mail, MapPin, Paperclip, RefreshCw, Search, Users, Video, WifiOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import { isAuthError, loadFolders, loadMail, loadMessage, refreshCalendar, signIn, stillSignedIn, useOutlook, type Folder } from "../../features/outlook/outlook";
import { groupByDay, joinable, messageToMarkdown, type MailFilter, type OutlookEvent, type OutlookMessage } from "../../features/outlook/outlookParse";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { toast } from "../../stores/toastStore";
import { Select } from "../ui/Select";
import { EmptyState, smallButton } from "../jira/JiraBits";
import { OutlookLogo } from "./OutlookLogo";

const hm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dayLabel = (day: string) => {
  const d = new Date(`${day}T12:00:00`);
  const today = new Date();
  const diff = Math.round((new Date(d.toDateString()).getTime() - new Date(today.toDateString()).getTime()) / 86_400_000);
  const name = d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  return diff === 0 ? `Today · ${name}` : diff === 1 ? `Tomorrow · ${name}` : name.charAt(0).toUpperCase() + name.slice(1);
};
const until = (ms: number, now: number) => {
  const m = Math.round((ms - now) / 60_000);
  return m <= 0 ? "now" : m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
};

/** Ticks every 30 s so "in 5 min" and the Join buttons stay current. */
function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export function OutlookView() {
  const me = useOutlook((s) => s.me);
  const [lost, setLost] = useState(false);
  useEffect(() => void stillSignedIn().then((ok) => setLost(!!me && !ok)), [me]);
  if (!isTauri) return <EmptyState icon={Mail} title="Outlook works in the desktop app">Sign-in needs the system browser and Keychain.</EmptyState>;
  if (!me || lost) return <Connect />;
  return <SignedIn />;
}

function Connect() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn();
    } catch (e) {
      setError(String(e).replace(/^Error:\s*/, ""));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid min-h-full place-items-center px-5 py-12">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.2, 0, 0, 1] }} className="w-[440px] max-w-full rounded-xl bg-bg-2 p-7 ring-1 ring-line-soft shadow-[0_24px_64px_-24px_rgba(0,0,0,0.6)]">
        <div className="mb-5 grid size-11 place-items-center rounded-xl bg-bg ring-1 ring-line-soft">
          <OutlookLogo size={24} />
        </div>
        <h1 className="font-prose text-[20px] font-semibold tracking-tight text-fg">Connect Outlook</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Your meetings with one-click join, and your mail with filters and search. Works with Microsoft 365 work accounts and Outlook.com.</p>
        <ul className="mt-5 space-y-2 text-[13px] text-fg-2">
          {[
            [CalendarDays, "Today's meetings and the week ahead"],
            [Video, "Join Teams, Meet or Zoom in one click"],
            [Inbox, "Mail: unread, attachments, important, search"],
          ].map(([Icon, t]) => {
            const I = Icon as typeof Mail;
            return (
              <li key={t as string} className="flex items-center gap-2.5">
                <I size={15} className="text-muted" /> {t as string}
              </li>
            );
          })}
        </ul>
        {error && <div className="mt-5 rounded-md bg-error/10 px-3 py-2 text-[12.5px] leading-relaxed text-error ring-1 ring-error/25">{error}</div>}
        <button onClick={() => void go()} disabled={busy} className="mt-6 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-fg text-[13.5px] font-medium text-bg transition hover:bg-fg/85 disabled:opacity-70">
          {busy ? <><Loader2 size={15} className="animate-spin" /> Finish signing in in your browser…</> : <><MicrosoftMark /> Sign in with Microsoft</>}
        </button>
        <div className="mt-4 flex items-center justify-center gap-1.5 text-[11.5px] text-faint">
          <Lock size={11} /> Read-only. Your session is stored in the macOS Keychain.
        </div>
      </motion.div>
    </div>
  );
}

const MicrosoftMark = () => (
  <svg width="15" height="15" viewBox="0 0 21 21" aria-hidden>
    <rect x="1" y="1" width="9" height="9" fill="#F25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
    <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
    <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
  </svg>
);

type Tab = "calendar" | "mail";

function SignedIn() {
  const me = useOutlook((s) => s.me)!;
  const [tab, setTab] = useState<Tab>("calendar");
  const [spin, setSpin] = useState(false);
  const refresh = () => {
    setSpin(true);
    void refreshCalendar().finally(() => setSpin(false));
    window.dispatchEvent(new Event("orbitr:outlook-refresh"));
  };
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 pb-16 pt-8">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-bg ring-1 ring-line-soft"><OutlookLogo size={22} /></div>
          <div className="min-w-0 flex-1">
            <h1 className="font-prose text-[20px] font-semibold tracking-tight text-fg">Outlook</h1>
            <div className="truncate text-[12px] text-muted">{me.name} · {me.email}</div>
          </div>
          <button onClick={refresh} title="Refresh" className="grid size-9 place-items-center rounded-lg text-muted ring-1 ring-line hover:bg-surface hover:text-fg">
            <RefreshCw size={14} className={cn(spin && "animate-spin")} />
          </button>
        </div>
        <div className="mt-6 flex">
          <div className="flex rounded-full bg-bg p-1 ring-1 ring-line-soft">
            {([["calendar", "Calendar", CalendarDays], ["mail", "Mail", Mail]] as const).map(([id, label, Icon]) => (
              <button key={id} onClick={() => setTab(id)} className={cn("relative flex h-8 items-center gap-1.5 rounded-full px-4 text-[12.5px] transition-colors", tab === id ? "text-bg" : "text-muted hover:text-fg")}>
                {tab === id && <motion.span layoutId="outlook-tab" className="absolute inset-0 rounded-full bg-fg" transition={{ type: "spring", stiffness: 520, damping: 40 }} />}
                <Icon size={13} className="relative" />
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="mt-6">{tab === "calendar" ? <Calendar /> : <MailPane />}</div>
      </div>
    </div>
  );
}

function JoinButton({ e, now, big }: { e: OutlookEvent; now: number; big?: boolean }) {
  if (!e.joinUrl) return null;
  const live = joinable(e, now);
  return (
    <button
      onClick={(ev) => (ev.stopPropagation(), void openUrl(e.joinUrl))}
      title={`Join on ${e.provider || "the meeting link"}`}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-lg font-medium transition",
        big ? "h-10 px-5 text-[13.5px]" : "h-8 px-3 text-[12.5px]",
        live ? "bg-success text-white shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-success)_20%,transparent)] hover:bg-success/90" : "text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg",
      )}
    >
      <Video size={big ? 15 : 13} /> Join{e.provider ? ` ${e.provider}` : ""}
    </button>
  );
}

function Calendar() {
  const { events, eventsAt, eventsError } = useOutlook();
  const now = useNow();
  const [openId, setOpenId] = useState<string | null>(null);
  const timed = events.filter((e) => !e.allDay);
  const next = timed.find((e) => e.end > now);
  const days = useMemo(() => groupByDay(events), [events]);

  if (eventsError && !events.length)
    return (
      <EmptyState icon={isAuthError(eventsError) ? Lock : WifiOff} tone="error" title={isAuthError(eventsError) ? "Sign in again" : "Couldn't load your calendar"} actions={<button onClick={() => void refreshCalendar()} className={smallButton}><RefreshCw size={12} /> retry</button>}>
        {eventsError.replace(/^Error:\s*/, "")}
      </EmptyState>
    );
  if (!eventsAt) return <Skeleton />;
  if (!events.length) return <EmptyState icon={CalendarDays} title="No meetings this week">Nothing on your calendar for the next 7 days.</EmptyState>;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      {next && (
        <div className="mb-8 rounded-2xl bg-bg p-5 ring-1 ring-line">
          <div className="flex items-center gap-2 text-[12px] text-muted">
            <span className={cn("size-2 rounded-full", now >= next.start ? "animate-pulse bg-success" : "bg-fg")} />
            {now >= next.start ? `Now · until ${hm(next.end)}` : `Next · ${until(next.start, now)}`}
          </div>
          <div className="mt-2 flex flex-wrap items-end gap-4">
            <div className="min-w-0 flex-1">
              <div className="font-prose text-[20px] font-semibold leading-snug text-fg">{next.subject}</div>
              <div className="mt-1 text-[13px] text-muted">
                {hm(next.start)} – {hm(next.end)}{next.organizer && ` · ${next.organizer}`}{next.attendees.length > 0 && ` · ${next.attendees.length} people`}
              </div>
            </div>
            <JoinButton e={next} now={now} big />
          </div>
        </div>
      )}
      <div className="space-y-7">
        {days.map(({ day, events: list }) => (
          <section key={day}>
            <h2 className="mb-2.5 text-[13px] font-semibold text-fg">{dayLabel(day)}</h2>
            <div className="space-y-2">
              {list.map((e) => {
                const past = e.end <= now;
                const open = openId === e.id;
                return (
                  <div key={e.id} className={cn("rounded-xl bg-bg ring-1 ring-line-soft transition", past && "opacity-50", open && "ring-line")}>
                    <button onClick={() => setOpenId(open ? null : e.id)} className="flex w-full items-center gap-4 px-4 py-3 text-left">
                      <div className="w-24 shrink-0 font-mono text-[12px] text-fg-2">{e.allDay ? "All day" : `${hm(e.start)}–${hm(e.end)}`}</div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-prose text-[14px] font-medium text-fg">{e.subject}</div>
                        <div className="truncate text-[12px] text-muted">{[e.organizer, e.location && !/^https?:/.test(e.location) ? e.location : ""].filter(Boolean).join(" · ")}</div>
                      </div>
                      {!past && <JoinButton e={e} now={now} />}
                    </button>
                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                          <div className="space-y-3 border-t border-line-soft px-4 py-3.5 text-[13px]">
                            {e.location && <div className="flex items-start gap-2 text-fg-2"><MapPin size={14} className="mt-0.5 shrink-0 text-muted" /> <span className="selectable break-all">{e.location}</span></div>}
                            {e.attendees.length > 0 && <div className="flex items-start gap-2 text-fg-2"><Users size={14} className="mt-0.5 shrink-0 text-muted" /> <span>{e.attendees.join(", ")}</span></div>}
                            {e.body && <div className="selectable max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface/40 px-3 py-2.5 font-prose text-[13px] leading-relaxed text-fg-2">{e.body}</div>}
                            {e.webLink && <button onClick={() => void openUrl(e.webLink)} className={smallButton}>Open in Outlook <ArrowUpRight size={12} /></button>}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </motion.div>
  );
}

const FILTERS: { id: MailFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "attachments", label: "Attachments" },
  { id: "important", label: "Important" },
];

function MailPane() {
  const [folder, setFolder] = useState("inbox");
  const [folders, setFolders] = useState<Folder[]>([]);
  const [filter, setFilter] = useState<MailFilter>("all");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [list, setList] = useState<OutlookMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => void loadFolders().then(setFolders, () => setFolders([])), []);
  useEffect(() => {
    const r = () => setNonce((n) => n + 1);
    window.addEventListener("orbitr:outlook-refresh", r);
    return () => window.removeEventListener("orbitr:outlook-refresh", r);
  }, []);
  useEffect(() => {
    let live = true;
    setList(null);
    setError(null);
    loadMail({ folder, filter, search }).then((r) => live && setList(r), (e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [folder, filter, search, nonce]);

  if (open) return <Reader id={open} onBack={() => setOpen(null)} />;

  return (
    <div>
      <form onSubmit={(e) => (e.preventDefault(), setSearch(text))} className="flex h-11 items-center gap-2.5 rounded-xl bg-bg px-4 ring-1 ring-line focus-within:ring-fg/40">
        <Search size={15} className="text-faint" />
        <input value={text} onChange={(e) => (setText(e.target.value), !e.target.value && setSearch(""))} placeholder="Search all mail, then ↵" className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-faint" />
      </form>
      {!search && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {folders.length > 0 && (
            <Select ariaLabel="Folder" className="w-48" value={folder} onChange={setFolder} options={[{ value: "inbox", label: "Inbox" }, ...folders.filter((f) => f.name.toLowerCase() !== "inbox").map((f) => ({ value: f.id, label: f.name, hint: f.unread ? `${f.unread} unread` : undefined }))]} />
          )}
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-7 rounded-full px-3 text-[12px] ring-1 transition-colors", filter === f.id ? "bg-fg text-bg ring-fg" : "text-muted ring-line hover:text-fg")}>
              {f.label}
            </button>
          ))}
        </div>
      )}
      <div className="mt-5">
        {error ? (
          <EmptyState icon={isAuthError(error) ? Lock : WifiOff} tone="error" title="Couldn't load mail" actions={<button onClick={() => setNonce((n) => n + 1)} className={smallButton}><RefreshCw size={12} /> retry</button>}>{error.replace(/^Error:\s*/, "")}</EmptyState>
        ) : !list ? (
          <Skeleton />
        ) : list.length === 0 ? (
          <EmptyState icon={search ? Search : Inbox} title={search ? "No mail found" : filter === "unread" ? "You're all caught up" : "Nothing here"}>{search ? "Try other words." : "No messages match this filter."}</EmptyState>
        ) : (
          <motion.div key={`${folder}-${filter}-${search}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="space-y-2">
            {list.map((m) => (
              <button key={m.id} onClick={() => setOpen(m.id)} className="block w-full rounded-xl bg-bg px-4 py-3 text-left ring-1 ring-line-soft transition hover:bg-surface/50 hover:ring-line">
                <div className="flex items-center gap-2 text-[13px]">
                  {m.unread && <span className="size-2 shrink-0 rounded-full bg-fg" />}
                  <span className={cn("truncate", m.unread ? "font-semibold text-fg" : "text-fg-2")}>{m.from}</span>
                  {m.important && <span className="rounded-full bg-error/15 px-1.5 text-[10.5px] font-medium text-error">important</span>}
                  {m.hasAttachments && <Paperclip size={12} className="shrink-0 text-muted" />}
                  <span className="ml-auto shrink-0 text-[11.5px] text-faint">{timeAgo(m.received)}</span>
                </div>
                <div className={cn("mt-1 truncate font-prose text-[14px]", m.unread ? "font-medium text-fg" : "text-fg-2")}>{m.subject}</div>
                <div className="mt-0.5 line-clamp-1 text-[12.5px] text-muted">{m.preview}</div>
              </button>
            ))}
          </motion.div>
        )}
      </div>
    </div>
  );
}

function Reader({ id, onBack }: { id: string; onBack: () => void }) {
  const [m, setM] = useState<OutlookMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void loadMessage(id).then(setM, (e) => setError(String(e))), [id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea") && onBack();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onBack]);
  const copy = async () => {
    if (!m) return;
    await navigator.clipboard.writeText(messageToMarkdown(m));
    toast({ kind: "success", title: "Mail copied for your agent" });
  };
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <button onClick={onBack} title="Back (Esc)" className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] text-fg-2 hover:bg-surface hover:text-fg">
          <ArrowLeft size={14} /> Mail
        </button>
        {m && (
          <span className="ml-auto flex gap-1.5">
            <button onClick={() => void copy()} className="flex h-8 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85"><Copy size={13} /> Copy for agent</button>
            {m.webLink && <button onClick={() => void openUrl(m.webLink)} className={cn(smallButton, "h-8 text-[12px]")}>Outlook <ArrowUpRight size={12} /></button>}
          </span>
        )}
      </div>
      {error ? (
        <EmptyState icon={WifiOff} tone="error" title="Couldn't open this mail">{error.replace(/^Error:\s*/, "")}</EmptyState>
      ) : !m ? (
        <Skeleton />
      ) : (
        <article>
          <h1 className="selectable font-prose text-[22px] font-semibold leading-tight tracking-tight text-fg">{m.subject}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <span className="font-medium text-fg">{m.from}</span>
            <span className="selectable text-muted">{m.fromAddress}</span>
            <span className="ml-auto flex items-center gap-1 text-[12px] text-faint"><Clock size={12} /> {new Date(m.received).toLocaleString()}</span>
          </div>
          <div className="selectable mt-6 whitespace-pre-wrap break-words rounded-xl bg-bg px-5 py-4 font-prose text-[14px] leading-7 text-fg-2 ring-1 ring-line-soft">{m.body || m.preview}</div>
        </article>
      )}
    </motion.div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="space-y-2.5 rounded-xl px-4 py-4 ring-1 ring-line-soft">
          <div className="h-2.5 w-28 animate-pulse rounded bg-surface" />
          <div className="h-3.5 animate-pulse rounded bg-surface" style={{ width: `${55 + ((i * 17) % 40)}%` }} />
        </div>
      ))}
    </div>
  );
}
