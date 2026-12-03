import { LayoutDashboard } from "lucide-react";
import { closeJob, goDashboard, openJenkins, openJob, useJenkins } from "../../features/jenkins/jenkins";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { JenkinsIcon, VpnBadge } from "./JenkinsBits";

/** Sidebar: Dashboard (always there) + one closable tab per job you opened. */
export function JenkinsSidebarSection({ filter = "" }: { filter?: string }) {
  const me = useJenkins((s) => s.me);
  const nav = useJenkins((s) => s.nav);
  const openJobs = useJenkins((s) => s.openJobs);
  const g = useActiveTabs();
  const on = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "jenkins";
  return (
    <SidebarSection id="jenkins" icon={JenkinsIcon} title="Jenkins" count={openJobs.length} defaultCollapsed>
      <SidebarItem
        icon={<LayoutDashboard size={14} className="text-muted" />}
        label={me ? "Dashboard" : "Connect Jenkins"}
        active={on && !nav.job}
        onClick={() => (goDashboard(), openJenkins())}
        trailing={<VpnBadge />}
      />
      {me && filter && !openJobs.some((j) => j.fullName.toLowerCase().includes(filter)) && <SidebarHint>No results for "{filter}"</SidebarHint>}
      {me &&
        openJobs.filter((j) => !filter || j.fullName.toLowerCase().includes(filter)).map((j) => (
          <SidebarItem
            key={j.fullName}
            icon={<JenkinsIcon size={13} />}
            label={decodeURIComponent(j.segments[j.segments.length - 1] ?? j.fullName)}
            tooltip={j.fullName}
            active={on && nav.job?.fullName === j.fullName}
            onClick={() => openJob(j, nav.job?.fullName === j.fullName ? nav.build : null)}
            onClose={() => closeJob(j.fullName)}
            closeLabel="Close job"
          />
        ))}
    </SidebarSection>
  );
}
