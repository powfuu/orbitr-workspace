import { CalendarDays, Video } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { openOutlook, useOutlook } from "../../features/outlook/outlook";
import { joinable } from "../../features/outlook/outlookParse";
import { useActiveTabs } from "../../stores/tabStore";
import { cn } from "../../lib/cn";
import { SidebarHint, SidebarSection } from "../sidebar/SidebarSection";
import { SidebarItem } from "../sidebar/SidebarItem";
import { OutlookIcon } from "./OutlookLogo";

const hm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Sidebar: open Outlook, and today's remaining meetings with a quick Join. */
export function OutlookSidebarSection() {
  const me = useOutlook((s) => s.me);
  const events = useOutlook((s) => s.events);
  const g = useActiveTabs();
  const onIt = g.tabs.find((t) => t.id === g.activeTabId)?.target.type === "outlook";
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const endOfDay = new Date(now).setHours(23, 59, 59, 999);
  const today = events.filter((e) => !e.allDay && e.end > now && e.start <= endOfDay);

  return (
    <SidebarSection id="outlook" icon={OutlookIcon} title="Outlook" count={today.length}>
      <SidebarItem icon={<CalendarDays size={14} className="text-muted" />} label={me ? "Calendar & mail" : "Connect Outlook"} active={onIt} onClick={openOutlook} />
      {me && today.length === 0 && <SidebarHint>No more meetings today.</SidebarHint>}
      {today.map((e) => {
        const live = joinable(e, now);
        return (
          <SidebarItem
            key={e.id}
            icon={<span className={cn("mx-[3px] size-2 rounded-full", now >= e.start ? "bg-success" : live ? "bg-fg" : "bg-faint")} />}
            label={e.subject}
            meta={hm(e.start)}
            tooltip={`${hm(e.start)}–${hm(e.end)}${e.organizer ? `  ·  ${e.organizer}` : ""}`}
            onClick={openOutlook}
            trailing={
              e.joinUrl ? (
                <button onClick={(ev) => (ev.stopPropagation(), void openUrl(e.joinUrl))} title={`Join ${e.provider || "meeting"}`} className={cn("grid size-6 place-items-center rounded-md", live ? "bg-success text-white" : "text-muted hover:bg-surface hover:text-fg")}>
                  <Video size={12} />
                </button>
              ) : undefined
            }
          />
        );
      })}
    </SidebarSection>
  );
}
