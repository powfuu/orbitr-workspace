import { Bell, Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { openJira, search, unreadCount, useJira } from "../../features/jira/jira";
import type { JiraIssue } from "../../features/jira/jiraParse";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";

/** Sidebar: Jira inbox (unread count) and the issues behind your branches. */
export function JiraSidebarSection() {
  const me = useJira((s) => s.me);
  const unread = useJira(unreadCount);
  const inboxAt = useJira((s) => s.inboxAt);
  const g = useActiveTabs();
  const onJira = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "jira";
  const [issues, setIssues] = useState<JiraIssue[]>([]);

  // Refresh alongside the inbox poll, so new branches show up without a restart.
  useEffect(() => {
    if (me) void search("branches").then((r) => setIssues(r ?? []), () => undefined);
  }, [me, inboxAt]);

  return (
    <SidebarSection id="jira" icon={Ticket} title="Jira" count={unread}>
      {!me ? (
        <SidebarHint action={<button onClick={() => openJira()} className="text-fg-2 hover:text-fg">Connect Jira →</button>}>
          Your issues, mentions and comments, ready to copy for an agent.
        </SidebarHint>
      ) : (
        <>
          <SidebarItem
            icon={<Bell size={14} className={unread ? "text-fg" : "text-muted"} />}
            label="Inbox"
            active={onJira}
            onClick={() => openJira()}
            trailing={unread > 0 ? <span className="rounded-full bg-fg px-1.5 font-mono text-[10px] font-semibold text-bg">{unread}</span> : undefined}
          />
          {issues.slice(0, 8).map((i) => (
            <SidebarItem key={i.key} icon={<Ticket size={14} className="text-muted" />} label={i.summary} meta={i.key} tooltip={`${i.key} · ${i.status}`} onClick={() => openJira(i.key)} />
          ))}
        </>
      )}
    </SidebarSection>
  );
}
