import { motion } from "framer-motion";
import { AtSign, Bell, CheckCheck, CircleUser, GitBranch, Inbox, Loader2, LogOut, MessageSquare, MousePointerClick, RefreshCw, Search, SearchX, Ticket, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { disconnect, markSeen, refreshInbox, search, stillConnected, useJira } from "../../features/jira/jira";
import type { JiraIssue, JiraView as View } from "../../features/jira/jiraParse";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { JiraConnect } from "./JiraConnect";
import { JiraIssueDetail } from "./JiraIssueDetail";
import { EmptyState, StatusChip, smallButton } from "./JiraBits";

type Tab = "inbox" | View;
const TABS: { id: Tab; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "inbox", icon: Bell },
  { id: "mine", label: "assigned to me", icon: CircleUser },
  { id: "branches", label: "my branches", icon: GitBranch },
  { id: "search", label: "search", icon: Search },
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
  const [tab, setTab] = useState<Tab>(focusKey ? "branches" : "inbox");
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
  const signOut = async () => {
    if (await confirmDialog({ title: "Disconnect Jira", message: `Remove the token for ${me!.name} on ${site} from the Keychain?`, okLabel: "Disconnect" })) void disconnect();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line-soft px-5 py-2.5">
        <div className="grid size-7 place-items-center rounded-lg bg-[#1868db] text-white">
          <Ticket size={14} />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="font-mono text-[12.5px] font-semibold text-fg">jira</div>
          <div className="truncate font-mono text-[10.5px] text-faint">{me!.name} · {site}</div>
        </div>
        <div className="ml-2 flex shrink-0 rounded-full bg-bg p-0.5 ring-1 ring-line-soft">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={cn("relative flex h-7 items-center gap-1.5 rounded-full px-3 font-mono text-[11.5px] transition-colors", tab === t.id ? "text-bg" : "text-muted hover:text-fg")}>
              {tab === t.id && <motion.span layoutId="jira-tab" className="absolute inset-0 rounded-full bg-fg" transition={{ type: "spring", stiffness: 520, damping: 40 }} />}
              <t.icon size={12} className="relative" />
              <span className="relative">{t.label}</span>
              {t.id === "inbox" && unread > 0 && <span className={cn("relative rounded-full px-1.5 text-[10px] font-semibold", tab === t.id ? "bg-bg text-fg" : "bg-fg text-bg")}>{unread}</span>}
            </button>
          ))}
        </div>
        <span className="ml-auto flex gap-1.5">
          <button onClick={refresh} title="Refresh" className={smallButton}>
            <RefreshCw size={12} className={cn(loading && "animate-spin")} />
          </button>
          <button onClick={() => void signOut()} title="Disconnect" className={smallButton}>
            <LogOut size={12} />
          </button>
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,400px)_1fr] @max-3xl:grid-cols-1">
        {/* Left: inbox or list */}
        <div className={cn("flex min-h-0 flex-col border-r border-line-soft @max-3xl:border-r-0", open && "@max-3xl:hidden")}>
          {tab === "search" && (
            <form onSubmit={(e) => (e.preventDefault(), setQuery(text))} className="border-b border-line-soft p-3">
              <div className="flex h-9 items-center gap-2 rounded-md bg-bg px-3 ring-1 ring-line focus-within:ring-fg/40">
                <Search size={13} className="text-faint" />
                <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="UAPM-185 or words, then ↵" className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-fg outline-none placeholder:text-faint" />
              </div>
            </form>
          )}
          {tab !== "inbox" && statuses.length > 1 && (
            <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-line-soft px-3 py-2">
              {["", ...statuses].map((s) => (
                <button key={s || "all"} onClick={() => setStatus(s)} className={cn("h-6 shrink-0 rounded-full px-2.5 font-mono text-[10.5px] ring-1 transition-colors", status === s ? "bg-fg text-bg ring-fg" : "text-muted ring-line hover:text-fg")}>
                  {s || "all"}
                </button>
              ))}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "inbox" ? (
              <InboxList open={open} onOpen={setOpen} unread={unread} error={inboxError} />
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
                <EmptyState icon={CheckCheck} title="Nothing assigned to you">No open issues have your name on them. Enjoy it.</EmptyState>
              ) : (
                <EmptyState icon={SearchX} title="No issues found">{tab === "branches" ? "The keys in your branches don't match issues you can see." : "Try other words or the exact key."}</EmptyState>
              )
            ) : (
              shown.map((i, n) => <IssueRow key={i.key} issue={i} index={n} active={open === i.key} onOpen={() => setOpen(i.key)} />)
            )}
          </div>
        </div>

        {/* Right: the open issue */}
        <div className={cn("min-h-0 overflow-y-auto", !open && "@max-3xl:hidden")}>
          {open && (
            <button onClick={() => setOpen(null)} className="hidden px-7 pt-4 font-mono text-[11px] text-muted hover:text-fg @max-3xl:block">← back to list</button>
          )}
          {open ? <JiraIssueDetail issueKey={open} /> : <EmptyState icon={MousePointerClick} title="Pick an issue">Its description, images and comments show here, ready to copy for your agent.</EmptyState>}
        </div>
      </div>
    </div>
  );
}

function IssueRow({ issue, index, active, onOpen }: { issue: JiraIssue; index: number; active: boolean; onOpen: () => void }) {
  return (
    <motion.button
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: Math.min(index, 12) * 0.015 }}
      onClick={onOpen}
      className={cn("block w-full border-b border-line-soft px-4 py-2.5 text-left transition-colors", active ? "bg-fg text-bg" : "hover:bg-surface/60")}
    >
      <div className="flex items-center gap-2">
        <span className={cn("font-mono text-[11px]", active ? "text-bg/70" : "text-muted")}>{issue.key}</span>
        <span className={cn("truncate font-mono text-[10px]", active ? "text-bg/60" : "text-faint")}>{issue.type}</span>
        <span className="ml-auto">{active ? <span className="font-mono text-[10px] uppercase text-bg/70">{issue.status}</span> : <StatusChip status={issue.status} category={issue.statusCategory} />}</span>
      </div>
      <div className={cn("mt-1 line-clamp-2 text-[12.5px] leading-snug", active ? "text-bg" : "text-fg")}>{issue.summary}</div>
      <div className={cn("mt-1 flex justify-between font-mono text-[10.5px]", active ? "text-bg/60" : "text-faint")}>
        <span className="truncate">{issue.assignee}</span>
        <span>{issue.updated ? timeAgo(Date.parse(issue.updated)) : ""}</span>
      </div>
    </motion.button>
  );
}

function InboxList({ open, onOpen, unread, error }: { open: string | null; onOpen: (k: string) => void; unread: number; error: string | null }) {
  const { notifications, seen, inboxAt } = useJira();
  const seenSet = new Set(seen);
  if (error && !notifications.length)
    return <EmptyState icon={WifiOff} tone="error" title="Couldn't load your inbox" actions={<button onClick={() => void refreshInbox(true)} className={smallButton}><RefreshCw size={12} /> retry</button>}>{error.replace(/^Error:\s*/, "")}</EmptyState>;
  if (!inboxAt) return <SkeletonRows />;
  if (!notifications.length)
    return <EmptyState icon={Inbox} title="You're all caught up">Mentions and new comments on issues you're assigned, reported or watching (last 30 days) land here.</EmptyState>;
  return (
    <div>
      <div className="flex items-center justify-between px-4 py-2 font-mono text-[10.5px] text-faint">
        <span>{unread ? `${unread} unread` : "all read"} · checks every 3 min</span>
        {unread > 0 && <button onClick={() => markSeen(notifications.map((n) => n.id))} className="flex items-center gap-1 text-fg-2 hover:text-fg"><CheckCheck size={11} /> mark all read</button>}
      </div>
      {notifications.map((n) => {
        const isNew = !seenSet.has(n.id);
        return (
          <button
            key={n.id}
            onClick={() => (markSeen([n.id]), onOpen(n.issueKey))}
            className={cn("relative block w-full border-b border-line-soft px-4 py-3 text-left transition-colors", open === n.issueKey ? "bg-surface-2" : "hover:bg-surface/60")}
          >
            {isNew && <span className="absolute left-1.5 top-4 size-1.5 rounded-full bg-fg" />}
            <div className="flex items-center gap-1.5 text-[12px]">
              {n.kind === "mention" ? <AtSign size={12} className="text-fg" /> : <MessageSquare size={12} className="text-muted" />}
              <span className={cn(isNew ? "font-semibold text-fg" : "text-fg-2")}>{n.author}</span>
              <span className="text-muted">{n.kind === "mention" ? "mentioned you" : "commented"}</span>
              <span className="ml-auto font-mono text-[10.5px] text-faint">{timeAgo(Date.parse(n.created))}</span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-muted">{n.issueKey} · {n.summary}</div>
            <div className={cn("mt-1 line-clamp-2 text-[12px] leading-snug", isNew ? "text-fg-2" : "text-faint")}>{n.excerpt}</div>
          </button>
        );
      })}
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="space-y-px">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="space-y-2 border-b border-line-soft px-4 py-3">
          <div className="h-2.5 w-24 animate-pulse rounded bg-surface" />
          <div className="h-3 animate-pulse rounded bg-surface" style={{ width: `${60 + ((i * 17) % 35)}%` }} />
        </div>
      ))}
      <div className="flex justify-center py-3 text-faint"><Loader2 size={14} className="animate-spin" /></div>
    </div>
  );
}
