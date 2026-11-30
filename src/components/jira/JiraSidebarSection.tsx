import { GitBranch, LayoutList, Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { loadBranchKeys, openJira, search, useJira } from "../../features/jira/jira";
import type { JiraIssue } from "../../features/jira/jiraParse";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { JiraIcon } from "./JiraLogo";

/** Sidebar: open Jira, and your tasks in the current sprint (a branch icon when you have a branch for it). */
export function JiraSidebarSection() {
  const me = useJira((s) => s.me);
  const inboxAt = useJira((s) => s.inboxAt);
  const branchKeys = useJira((s) => s.branchKeys);
  const g = useActiveTabs();
  const onJira = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "jira";
  const [issues, setIssues] = useState<JiraIssue[] | null>(null);

  // Refreshed alongside the comments poll.
  useEffect(() => {
    if (!me) return;
    void loadBranchKeys().catch(() => undefined);
    void search("mine", { sprint: "current" }).then((r) => setIssues(r ?? []), () => setIssues([]));
  }, [me, inboxAt]);

  return (
    <SidebarSection id="jira" icon={JiraIcon} title="Jira" count={issues?.length ?? 0}>
      <SidebarItem icon={<LayoutList size={14} className="text-muted" />} label={me ? "All issues" : "Connect Jira"} meta={me ? issues?.[0]?.sprints[0]?.name : undefined} active={onJira} onClick={() => openJira()} />
      {me && issues?.length === 0 && <SidebarHint>Nothing assigned to you in the current sprint.</SidebarHint>}
      {issues?.map((i) => {
        const hasBranch = branchKeys.includes(i.key);
        return (
          <SidebarItem
            key={i.key}
            icon={hasBranch ? <GitBranch size={13} className="text-fg-2" /> : <Ticket size={13} className="text-muted" />}
            label={i.summary}
            meta={i.key}
            tooltip={`${i.key} · ${i.status}${hasBranch ? "  ·  you have a branch for it" : ""}`}
            onClick={() => openJira(i.key)}
          />
        );
      })}
    </SidebarSection>
  );
}
