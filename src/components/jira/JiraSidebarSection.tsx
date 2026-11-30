import { GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import { openJira, search, useJira } from "../../features/jira/jira";
import type { JiraIssue } from "../../features/jira/jiraParse";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { JiraIcon, JiraLogo } from "./JiraLogo";

/** Sidebar: open Jira, and the issues behind your branches (feature/UAPM-185-…). */
export function JiraSidebarSection() {
  const me = useJira((s) => s.me);
  const inboxAt = useJira((s) => s.inboxAt);
  const g = useActiveTabs();
  const onJira = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "jira";
  const [issues, setIssues] = useState<JiraIssue[]>([]);

  // Refreshed alongside the comments poll, so new branches show up without a restart.
  useEffect(() => {
    if (me) void search("branches").then((r) => setIssues(r ?? []), () => undefined);
  }, [me, inboxAt]);

  return (
    <SidebarSection id="jira" icon={JiraIcon} title="Jira" count={issues.length}>
      <SidebarItem icon={<JiraLogo size={14} />} label="Jira" meta={me ? undefined : "connect"} active={onJira} onClick={() => openJira()} />
      {me && issues.length === 0 && <SidebarHint>Branches named like feature/UAPM-185-… show their issue here.</SidebarHint>}
      {issues.map((i) => (
        <SidebarItem key={i.key} icon={<GitBranch size={13} className="text-muted" />} label={i.summary} meta={i.key} tooltip={`${i.key} · ${i.status}`} onClick={() => openJira(i.key)} />
      ))}
    </SidebarSection>
  );
}
