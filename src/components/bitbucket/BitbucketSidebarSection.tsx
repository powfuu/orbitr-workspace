import { FolderGit2, LayoutDashboard } from "lucide-react";
import { useBitbucket } from "../../features/bitbucket/bitbucket";
import { bbHome, closeBbRepo, openBbRepo, openBitbucket, useBbBrowse } from "../../features/bitbucket/bitbucketBrowse";
import { useActiveTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { BitbucketLogo } from "../git/pr/PrBits";
import type { LucideIcon } from "lucide-react";

export const BitbucketIcon = BitbucketLogo as unknown as LucideIcon;

/** Sidebar: Dashboard (always there) + one closable tab per repository you opened. */
export function BitbucketSidebarSection({ filter = "" }: { filter?: string }) {
  const me = useBitbucket((s) => s.me);
  const nav = useBbBrowse((s) => s.nav);
  const openRepos = useBbBrowse((s) => s.openRepos);
  const g = useActiveTabs();
  const on = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "bitbucket";
  const same = (a: { workspace: string; slug: string } | null, b: { workspace: string; slug: string }) => !!a && a.workspace === b.workspace && a.slug === b.slug;
  return (
    <SidebarSection id="bitbucket" icon={BitbucketIcon} title="Bitbucket" count={openRepos.length} defaultCollapsed>
      <SidebarItem icon={<LayoutDashboard size={14} className="text-muted" />} label={me ? "Dashboard" : "Connect Bitbucket"} active={on && !nav.repo} onClick={() => (bbHome(), openBitbucket())} />
      {me && filter && !openRepos.some((r) => `${r.workspace}/${r.name}`.toLowerCase().includes(filter)) && <SidebarHint>No results for "{filter}"</SidebarHint>}
      {me &&
        openRepos.filter((r) => !filter || `${r.workspace}/${r.name}`.toLowerCase().includes(filter)).map((r) => (
          <SidebarItem
            key={`${r.workspace}/${r.slug}`}
            icon={<FolderGit2 size={13} className="text-muted" />}
            label={r.name}
            tooltip={`${r.workspace}/${r.slug}`}
            active={on && same(nav.repo, r)}
            onClick={() => openBbRepo(r)}
            onClose={() => closeBbRepo(r)}
            closeLabel="Close repository"
          />
        ))}
    </SidebarSection>
  );
}
