import { Bot, Plus, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AGENTS } from "../../features/agents/registry";
import { agentTargets } from "../../features/web/webActions";
import { useLayout } from "../../stores/layoutStore";
import type { ID } from "../../types";
import { AgentGlyph } from "../ui/AgentGlyph";
import { smallButton } from "../jira/JiraBits";
import { cn } from "../../lib/cn";

/** Button that asks which running agent to use. With a single one it goes straight there. */
export function SendMenu({ label, icon: Icon = Bot, projectId, onPick, disabled, className, title }: {
  label: string;
  icon?: LucideIcon;
  projectId?: ID;
  onPick: (agentId: ID) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => !(e.target instanceof Node && menu.current?.contains(e.target)) && setAt(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setAt(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [at]);
  const agents = at ? agentTargets(projectId) : [];
  const item = "flex h-7 w-full items-center gap-2 rounded px-2 text-left text-[12px] text-fg-2 hover:bg-surface-2 hover:text-fg";
  return (
    <>
      <button
        ref={button}
        disabled={disabled}
        title={title}
        aria-haspopup="menu"
        className={cn(className ?? smallButton, "disabled:opacity-40")}
        onClick={(e) => {
          e.stopPropagation();
          const list = agentTargets(projectId);
          if (list.length === 1) return onPick(list[0]!.id);
          const r = button.current!.getBoundingClientRect();
          const up = r.bottom > innerHeight - 220;
          setAt({ x: Math.min(r.left, innerWidth - 268), y: up ? innerHeight - r.top + 6 : r.bottom + 6, up });
        }}
      >
        <Icon size={12} /> {label}
      </button>
      {at &&
        createPortal(
          <div ref={menu} role="menu" className="fixed z-50 max-h-52 w-64 overflow-y-auto rounded-lg bg-surface p-1 shadow-pop" style={{ left: at.x, ...(at.up ? { bottom: at.y } : { top: at.y }) }}>
            {agents.map((a) => (
              <button key={a.id} role="menuitem" className={item} onClick={() => (setAt(null), onPick(a.id))}>
                <AgentGlyph agent={AGENTS[a.kind]} size={14} /> <span className="truncate">{a.name}</span>
              </button>
            ))}
            {!agents.length && <div className="px-2 py-1.5 text-[11.5px] text-faint">No agent is running.</div>}
            <button role="menuitem" className={item} onClick={() => (setAt(null), useLayout.getState().setPaletteOpen(true, "Start "))}>
              <Plus size={14} /> Start an agent…
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
