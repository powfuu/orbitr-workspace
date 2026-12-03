import { LayoutList } from "lucide-react";
import { openJenkins, useJenkins } from "../../features/jenkins/jenkins";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { JenkinsIcon, VpnBadge } from "./JenkinsBits";

/** Sidebar: open Jenkins, with the live VPN state. */
export function JenkinsSidebarSection() {
  const me = useJenkins((s) => s.me);
  const g = useActiveTabs();
  const on = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "jenkins";
  return (
    <SidebarSection id="jenkins" icon={JenkinsIcon} title="Jenkins" count={0} defaultCollapsed>
      <SidebarItem icon={<LayoutList size={14} className="text-muted" />} label={me ? "Deploys" : "Connect Jenkins"} active={on} onClick={() => openJenkins()} trailing={<VpnBadge />} />
    </SidebarSection>
  );
}
