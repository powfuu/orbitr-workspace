import { motion } from "framer-motion";
import { AtSign, CheckCheck, CircleUser, GitBranch, Inbox, Loader2, LogOut, MessageSquare, RefreshCw, Search, SearchX, Ticket, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { disconnect, refreshInbox, search, stillConnected, useJira } from "../../features/jira/jira";
import type { JiraIssue, JiraSprint, JiraView as View, SprintFilter } from "../../features/jira/jiraParse";
import { Select } from "../ui/Select";
import { isTauri } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { JiraConnect } from "./JiraConnect";
import { JiraIssueDetail } from "./JiraIssueDetail";
import { JiraLogo } from "./JiraLogo";
import { EmptyState, StatusChip, range, smallButton } from "./JiraBits";

type Tab = "inbox" | View;

const SPRINTS: { id: SprintFilter; label: string }[] = [
  { id: "current", label: "Current sprint" },
  { id: "future", label: "Upcoming" },
  { id: "past", label: "Past" },
  { id: "all", label: "All" },
];

const daysLeft = (x: JiraSprint) => {
  if (!x.end) return null;
  const n = Math.ceil((Date.parse(`${x.end}T23:59:59`) - Date.now()) / 86_400_000);
  return n < 0 ? "ended" : n === 0 ? "ends today" : `${n} day${n === 1 ? "" : "s"} left`;
};
const TABS: { id: Tab; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "Recent comments", icon: MessageSquare },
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
  const { me, site, inboxError, focusKey } = useJira();
  const [tab, setTab] = useState<Tab>("inbox");
  const [open, setOpen] = useState<string | null>(focusKey);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [sprint, setSprint] = useState<SprintFilter>("current");
  // Past sprints seen so far (to pick one), newest first.
  const [pastSprints, setPastSprints] = useState<JiraSprint[]>([]);
  const [issues, setIssues] = useState<JiraIssue[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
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
    search(tab, { text: query, sprint: tab === "search" ? "all" : sprint })
      .then((r) => live && setIssues(r), (e) => live && (setError(String(e)), setIssues(undefined)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [tab, query, nonce, sprint]);
  useEffect(() => setStatus(""), [tab, sprint]);
  useEffect(() => {
    if (sprint !== "past" || !issues) return;
    const byId = new Map(issues.flatMap((i) => i.sprints).filter((x) => x.state === "closed").map((x) => [x.id, x]));
    setPastSprints([...byId.values()].sort((a, b) => b.start.localeCompare(a.start)));
  }, [issues, sprint]);
  // The open sprint the listed issues are in (for its name and dates).
  const current = useMemo(() => (issues ?? []).flatMap((i) => i.sprints).find((x) => x.state === "active"), [issues]);

  const statuses = useMemo(() => [...new Set((issues ?? []).map((i) => i.status))].sort(), [issues]);
  const shown = (issues ?? []).filter((i) => !status || i.status === status);
  const refresh = () => (tab === "inbox" ? void refreshInbox() : setNonce((n) => n + 1));

  // Inside an issue only the issue shows: no tabs, no list.
  if (open) return <JiraIssueDetail issueKey={open} onBack={back} />;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 pb-16 pt-8">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-bg ring-1 ring-line-soft">
            <JiraLogo size={20} />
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
        {tab !== "inbox" && tab !== "search" && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-bg p-0.5 ring-1 ring-line-soft">
              {SPRINTS.map((o) => (
                <button key={o.id} onClick={() => setSprint(o.id)} className={cn("h-7 rounded-md px-3 text-[12px] transition-colors", (o.id === "past" ? sprint === "past" || typeof sprint === "number" : sprint === o.id) ? "bg-surface-2 font-medium text-fg" : "text-muted hover:text-fg")}>
                  {o.label}
                </button>
              ))}
            </div>
            {(sprint === "past" || typeof sprint === "number") && pastSprints.length > 0 && (
              <Select
                ariaLabel="Sprint"
                className="w-64"
                value={String(sprint)}
                onChange={(v) => setSprint(v === "past" ? "past" : Number(v))}
                options={[{ value: "past", label: "All past sprints" }, ...pastSprints.map((x) => ({ value: String(x.id), label: x.name, hint: range(x) }))]}
              />
            )}
            {sprint === "current" && current && (
              <span className="text-[12px] text-muted">
                <span className="font-medium text-fg-2">{current.name}</span> · {range(current)}
                {daysLeft(current) !== null && <span className="text-faint"> · {daysLeft(current)}</span>}
              </span>
            )}
          </div>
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
            <InboxList onOpen={setOpen} error={inboxError} />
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
              <EmptyState icon={CheckCheck} title={sprint === "current" ? "Nothing for you in this sprint" : sprint === "future" ? "Nothing planned for you yet" : "Nothing assigned to you"}>{sprint === "current" ? "No issues assigned to you in the open sprint. Try Upcoming or All." : "Try another sprint filter."}</EmptyState>
            ) : (
              <EmptyState icon={SearchX} title="No issues found">{tab === "branches" ? "The keys in your branches don't match issues you can see." : "Try other words or the exact key."}</EmptyState>
            )
          ) : (
            <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="space-y-2">
              {shown.map((i) => <IssueRow key={i.key} issue={i} onOpen={() => setOpen(i.key)} />)}
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}

function IssueRow({ issue, onOpen }: { issue: JiraIssue; onOpen: () => void }) {
  return (
    <button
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
        <span className="truncate">
          {issue.assignee}
          {issue.sprints[0] && <span className="text-faint"> · {issue.sprints[0].name}</span>}
        </span>
        <span className="shrink-0 text-faint">{issue.updated ? timeAgo(Date.parse(issue.updated)) : ""}</span>
      </div>
    </button>
  );
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase();

function InboxList({ onOpen, error }: { onOpen: (k: string) => void; error: string | null }) {
  const { notifications, inboxAt } = useJira();
  if (error && !notifications.length)
    return <EmptyState icon={WifiOff} tone="error" title="Couldn't load recent comments" actions={<button onClick={() => void refreshInbox()} className={smallButton}><RefreshCw size={12} /> retry</button>}>{error.replace(/^Error:\s*/, "")}</EmptyState>;
  if (!inboxAt) return <SkeletonRows />;
  if (!notifications.length)
    return <EmptyState icon={Inbox} title="No new comments">Comments from others on issues you're assigned, reported or watching (last 30 days) show here.</EmptyState>;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      <div className="mb-3 text-[12px] text-faint">Last 30 days · updated {timeAgo(inboxAt)}</div>
      <div className="space-y-2">
        {notifications.map((n) => (
          <button key={n.id} onClick={() => onOpen(n.issueKey)} className="flex w-full gap-3 rounded-xl bg-bg px-4 py-3.5 text-left ring-1 ring-line-soft transition hover:bg-surface/50 hover:ring-line">
            <span className="relative shrink-0">
              <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-[11.5px] font-semibold text-fg-2">{initials(n.author)}</span>
              {n.kind === "mention" && (
                <span title="Mentions you" className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-fg text-bg ring-2 ring-bg-2">
                  <AtSign size={9} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5 text-[13px]">
                <span className="font-semibold text-fg">{n.author}</span>
                <span className="text-muted">{n.kind === "mention" ? "mentioned you" : "commented"}</span>
                <span className="ml-auto shrink-0 text-[11.5px] text-faint">{timeAgo(Date.parse(n.created))}</span>
              </span>
              <span className="mt-0.5 block truncate text-[12px] text-muted"><span className="font-mono">{n.issueKey}</span> · {n.summary}</span>
              <span className="mt-2 line-clamp-2 border-l-2 border-line pl-2.5 font-prose text-[13px] leading-relaxed text-fg-2">{n.excerpt}</span>
            </span>
          </button>
        ))}
      </div>
    </motion.div>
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
