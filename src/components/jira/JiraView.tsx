import { motion } from "framer-motion";
import { AtSign, Bell, CheckCheck, CircleUser, GitBranch, Inbox, Loader2, LogOut, MessageSquare, RefreshCw, Search, SearchX, Ticket, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { disconnect, markSeen, refreshInbox, search, stillConnected, useJira } from "../../features/jira/jira";
import type { JiraIssue, JiraView as View } from "../../features/jira/jiraParse";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { JiraConnect } from "./JiraConnect";
import { JiraIssueDetail } from "./JiraIssueDetail";
import { EmptyState, StatusChip, smallButton } from "./JiraBits";

type Tab = "inbox" | View;
const TABS: { id: Tab; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "Inbox", icon: Bell },
  { id: "mine", label: "Assigned to me", icon: CircleUser },
  { id: "branches", label: "My branches", icon: GitBranch },
  { id: "search", label: "Search", icon: Search },
];

const isAuthError = (e: string) => /refused the token|not connected/i.test(e);

/** Jira tab: connect screen, or inbox / lists on the left and the open issue on the right. */
export function JiraView() {
  const me = useJira((s) => s.me);
  const [lost, setLost] = useState(false);
  // The Keychain entry can be removed outside the app: then show the connect screen again.
  useEffect(() => void stillConnected().then((ok) => setLost(!!me && !ok)), [me]);

  if (!isTauri)
    return <EmptyState icon={Ticket} title="Jira works in the desktop app">It needs the macOS Keychain to keep your token safe.</EmptyState>;
  if (!me || lost) return <JiraConnect />;
  return <Connected />;
}

function Connected() {
  const { me, site, notifications, seen, inboxError, focusKey } = useJira();
  const [tab, setTab] = useState<Tab>("inbox");
  const [open, setOpen] = useState<string | null>(focusKey);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [issues, setIssues] = useState<JiraIssue[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  const seenSet = useMemo(() => new Set(seen), [seen]);
  const unread = notifications.filter((n) => !seenSet.has(n.id)).length;
  const back = useCallback(() => setOpen(null), []);

  // Opening from the sidebar / a notification focuses that issue.
  useEffect(() => {
    if (!focusKey) return;
    setOpen(focusKey);
    useJira.setState({ focusKey: null });
  }, [focusKey]);

  useEffect(() => {
    if (tab === "inbox") return;
    let live = true;
    setLoading(true);
    setError(null);
    search(tab, { text: query })
      .then((r) => live && setIssues(r), (e) => live && (setError(String(e)), setIssues(undefined)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [tab, query, nonce]);
  useEffect(() => setStatus(""), [tab]);

  const statuses = useMemo(() => [...new Set((issues ?? []).map((i) => i.status))].sort(), [issues]);
  const shown = (issues ?? []).filter((i) => !status || i.status === status);
  const refresh = () => (tab === "inbox" ? void refreshInbox(true) : setNonce((n) => n + 1));

  // Inside an issue only the issue shows: no tabs, no list.
  if (open) return <JiraIssueDetail issueKey={open} onBack={back} />;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 pb-16 pt-8">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[#1868db] text-white shadow-sm">
            <Ticket size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-prose text-[20px] font-semibold tracking-tight text-fg">Jira</h1>
            <div className="truncate text-[12px] text-muted">{me!.name} · {site}</div>
          </div>
          <button onClick={refresh} title="Refresh" className="grid size-9 place-items-center rounded-lg text-muted ring-1 ring-line hover:bg-surface hover:text-fg">
            <RefreshCw size={14} className={cn(loading && "animate-spin")} />
          </button>
        </div>

        <div className="no-scrollbar mt-6 flex overflow-x-auto">
          <div className="flex shrink-0 rounded-full bg-bg p-1 ring-1 ring-line-soft">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} className={cn("relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] transition-colors", tab === t.id ? "text-bg" : "text-muted hover:text-fg")}>
                {tab === t.id && <motion.span layoutId="jira-tab" className="absolute inset-0 rounded-full bg-fg" transition={{ type: "spring", stiffness: 520, damping: 40 }} />}
                <t.icon size={13} className="relative" />
                <span className="relative">{t.label}</span>
                {t.id === "inbox" && unread > 0 && <span className={cn("relative rounded-full px-1.5 text-[10.5px] font-semibold", tab === t.id ? "bg-bg text-fg" : "bg-fg text-bg")}>{unread}</span>}
              </button>
            ))}
          </div>
        </div>

        {tab === "search" && (
          <form onSubmit={(e) => (e.preventDefault(), setQuery(text))} className="mt-4">
            <div className="flex h-11 items-center gap-2.5 rounded-xl bg-bg px-4 ring-1 ring-line focus-within:ring-fg/40">
              <Search size={15} className="text-faint" />
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Issue key (UAPM-185) or words, then ↵" className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-faint" />
            </div>
          </form>
        )}
        {tab !== "inbox" && statuses.length > 1 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {["", ...statuses].map((s) => (
              <button key={s || "all"} onClick={() => setStatus(s)} className={cn("h-7 rounded-full px-3 text-[12px] ring-1 transition-colors", status === s ? "bg-fg text-bg ring-fg" : "text-muted ring-line hover:text-fg")}>
                {s || "All"}
              </button>
            ))}
          </div>
        )}

        <div className="mt-5">
          {tab === "inbox" ? (
            <InboxList onOpen={setOpen} unread={unread} error={inboxError} />
          ) : error ? (
            <EmptyState icon={isAuthError(error) ? CircleUser : WifiOff} tone="error" title={isAuthError(error) ? "Jira refused your token" : "Couldn't reach Jira"} actions={
              <>
                <button onClick={refresh} className={smallButton}><RefreshCw size={12} /> retry</button>
                {isAuthError(error) && <button onClick={() => void disconnect()} className={smallButton}><LogOut size={12} /> reconnect</button>}
              </>
            }>
              {error.replace(/^Error:\s*/, "")}
            </EmptyState>
          ) : issues === undefined || (loading && !issues) ? (
            <SkeletonRows />
          ) : issues === null ? (
            tab === "branches" ? (
              <EmptyState icon={GitBranch} title="No Jira keys in your branches">Branches named like <span className="font-mono text-fg-2">feature/UAPM-185-…</span> show their issue here.</EmptyState>
            ) : (
              <EmptyState icon={Search} title="Search Jira">Type an issue key or some words and press ↵.</EmptyState>
            )
          ) : shown.length === 0 ? (
            tab === "mine" ? (
              <EmptyState icon={CheckCheck} title="Nothing assigned to you">No open issues have your name on them.</EmptyState>
            ) : (
              <EmptyState icon={SearchX} title="No issues found">{tab === "branches" ? "The keys in your branches don't match issues you can see." : "Try other words or the exact key."}</EmptyState>
            )
          ) : (
            <div className="space-y-2">{shown.map((i, n) => <IssueRow key={i.key} issue={i} index={n} onOpen={() => setOpen(i.key)} />)}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function IssueRow({ issue, index, onOpen }: { issue: JiraIssue; index: number; onOpen: () => void }) {
  return (
    <motion.button
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 12) * 0.02, duration: 0.2 }}
      onClick={onOpen}
      className="block w-full rounded-xl bg-bg px-4 py-3.5 text-left ring-1 ring-line-soft transition hover:bg-surface/50 hover:ring-line"
    >
      <div className="flex items-center gap-2 text-[12px]">
        <span className="font-mono text-muted">{issue.key}</span>
        <span className="text-faint">·</span>
        <span className="text-faint">{issue.type}</span>
        {issue.priority && <><span className="text-faint">·</span><span className="text-faint">{issue.priority}</span></>}
        <span className="ml-auto"><StatusChip status={issue.status} category={issue.statusCategory} /></span>
      </div>
      <div className="mt-1.5 font-prose text-[14.5px] font-medium leading-snug text-fg">{issue.summary}</div>
      <div className="mt-2 flex justify-between text-[12px] text-muted">
        <span className="truncate">{issue.assignee}</span>
        <span className="shrink-0 text-faint">{issue.updated ? timeAgo(Date.parse(issue.updated)) : ""}</span>
      </div>
    </motion.button>
  );
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase();

function InboxList({ onOpen, unread, error }: { onOpen: (k: string) => void; unread: number; error: string | null }) {
  const { notifications, seen, inboxAt } = useJira();
  const seenSet = new Set(seen);
  if (error && !notifications.length)
    return <EmptyState icon={WifiOff} tone="error" title="Couldn't load your inbox" actions={<button onClick={() => void refreshInbox(true)} className={smallButton}><RefreshCw size={12} /> retry</button>}>{error.replace(/^Error:\s*/, "")}</EmptyState>;
  if (!inboxAt) return <SkeletonRows />;
  if (!notifications.length)
    return <EmptyState icon={Inbox} title="You're all caught up">Mentions and new comments on issues you're assigned, reported or watching (last 30 days) land here.</EmptyState>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between text-[12px] text-muted">
        <span>{unread ? <><b className="font-semibold text-fg">{unread}</b> unread</> : "All read"} <span className="text-faint">· checks every 3 min</span></span>
        {unread > 0 && <button onClick={() => markSeen(notifications.map((n) => n.id))} className="flex items-center gap-1 rounded-md px-2 py-1 text-fg-2 hover:bg-surface hover:text-fg"><CheckCheck size={13} /> Mark all read</button>}
      </div>
      <div className="space-y-2">
        {notifications.map((n) => {
          const isNew = !seenSet.has(n.id);
          return (
            <button
              key={n.id}
              onClick={() => (markSeen([n.id]), onOpen(n.issueKey))}
              className={cn("flex w-full gap-3 rounded-xl px-4 py-3.5 text-left ring-1 transition", isNew ? "bg-bg ring-line hover:bg-surface/50" : "ring-line-soft hover:bg-surface/40")}
            >
              <span className="relative shrink-0">
                <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-[11.5px] font-semibold text-fg-2">{initials(n.author)}</span>
                <span className={cn("absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full ring-2 ring-bg-2", n.kind === "mention" ? "bg-fg text-bg" : "bg-surface-2 text-muted")}>
                  {n.kind === "mention" ? <AtSign size={9} strokeWidth={3} /> : <MessageSquare size={8} strokeWidth={3} />}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5 text-[13px]">
                  <span className={cn(isNew ? "font-semibold text-fg" : "text-fg-2")}>{n.author}</span>
                  <span className="text-muted">{n.kind === "mention" ? "mentioned you" : "commented"}</span>
                  <span className="ml-auto shrink-0 text-[11.5px] text-faint">{timeAgo(Date.parse(n.created))}</span>
                  {isNew && <span className="size-2 shrink-0 self-center rounded-full bg-fg" />}
                </span>
                <span className="mt-0.5 block truncate text-[12px] text-muted"><span className="font-mono">{n.issueKey}</span> · {n.summary}</span>
                <span className={cn("mt-2 line-clamp-2 border-l-2 border-line pl-2.5 font-prose text-[13px] leading-relaxed", isNew ? "text-fg-2" : "text-faint")}>{n.excerpt}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="space-y-2.5 rounded-xl px-4 py-4 ring-1 ring-line-soft">
          <div className="h-2.5 w-28 animate-pulse rounded bg-surface" />
          <div className="h-3.5 animate-pulse rounded bg-surface" style={{ width: `${55 + ((i * 17) % 40)}%` }} />
        </div>
      ))}
      <div className="flex justify-center py-3 text-faint"><Loader2 size={14} className="animate-spin" /></div>
    </div>
  );
}
