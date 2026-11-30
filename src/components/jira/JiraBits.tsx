import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import type { JiraSprint } from "../../features/jira/jiraParse";

const day = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "?");
/** "17 Nov – 1 Dec". */
export const range = (x: JiraSprint) => `${day(x.start)} – ${day(x.end)}`;


/** Status pill coloured by Jira's status category (to do / in progress / done). */
export function StatusChip({ status, category }: { status: string; category: string }) {
  if (!status) return null;
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium",
        category === "done" ? "bg-success/15 text-success" : category === "indeterminate" ? "bg-[#1868db]/15 text-[#4c8ef7]" : "bg-surface-2 text-fg-2",
      )}
    >
      {status}
    </span>
  );
}

/** Friendly empty / error state: icon, title, one line, optional actions. */
export function EmptyState({ icon: Icon, title, children, actions, tone = "muted" }: { icon: LucideIcon; title: string; children?: ReactNode; actions?: ReactNode; tone?: "muted" | "error" }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }} className="grid place-items-center px-6 py-14 text-center">
      <div className={cn("mb-3 grid size-10 place-items-center rounded-xl ring-1", tone === "error" ? "bg-error/10 text-error ring-error/25" : "bg-surface text-muted ring-line-soft")}>
        <Icon size={17} />
      </div>
      <div className="text-[13px] font-medium text-fg">{title}</div>
      {children && <div className="mt-1 max-w-xs text-[12px] leading-relaxed text-muted">{children}</div>}
      {actions && <div className="mt-4 flex gap-2">{actions}</div>}
    </motion.div>
  );
}

export const smallButton = "flex h-7 items-center gap-1.5 rounded-md px-2.5 font-mono text-[11px] text-fg-2 ring-1 ring-line hover:bg-surface hover:text-fg";
