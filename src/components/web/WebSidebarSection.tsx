import { Globe } from "lucide-react";
import { closeWeb, openWeb, useWebLive, useWebPages, type WebPage } from "../../features/web/webStore";
import { failed } from "../../features/web/model";
import { useActiveTabs, useTabs } from "../../stores/tabStore";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";

export const pageName = (p: WebPage) => p.title || p.url.replace(/^https?:\/\//, "").replace(/\/$/, "") || "New page";

export function WebSidebarSection({ filter = "" }: { filter?: string }) {
  const pages = useWebPages((s) => s.pages);
  const g = useActiveTabs();
  const active = g.tabs.find((t) => t.id === g.activeTabId)?.target;
  const shown = pages.filter((p) => `${p.title} ${p.url}`.toLowerCase().includes(filter));
  return (
    <SidebarSection id="web" icon={Globe} title="Web" count={pages.length} onAdd={() => openWeb()} addLabel="New web page">
      {!shown.length && (
        <SidebarHint action={!filter && <button onClick={() => openWeb()} className="text-accent hover:underline">Open a page →</button>}>
          {filter ? `No results for "${filter}"` : "Run your web app here with its console, recorder and stores."}
        </SidebarHint>
      )}
      {shown.map((p) => (
        <SidebarItem
          key={p.id}
          icon={<Globe size={14} className="text-muted" />}
          label={pageName(p)}
          tooltip={p.url || undefined}
          trailing={<Badge id={p.id} />}
          active={active?.type === "web" && active.id === p.id}
          onClick={() => useTabs.getState().open({ type: "web", id: p.id })}
          onClose={() => closeWeb(p.id)}
          closeLabel="Close page"
        />
      ))}
    </SidebarSection>
  );
}

function Badge({ id }: { id: string }) {
  const recording = useWebLive((s) => !!s.byId[id]?.recording);
  const bad = useWebLive((s) => (s.byId[id] ? s.byId[id].log.logs.filter((l) => l.level === "error").length + s.byId[id].log.net.filter(failed).length : 0));
  if (recording) return <span className="h-2 w-2 animate-pulse rounded-full bg-error" title="Recording" />;
  return bad ? <span className="font-mono text-[10px] text-error">{bad}</span> : null;
}
