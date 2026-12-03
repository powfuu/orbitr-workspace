import { AnimatePresence, motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface Crumb {
  key: string;
  label: ReactNode;
  onClick?: () => void;
}

const EASE = [0.2, 0, 0, 1] as const;

/** Animated breadcrumb: the last crumb is the current screen; earlier ones navigate back. */
export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav className="flex min-w-0 items-center gap-1 overflow-hidden">
      <AnimatePresence initial={false} mode="popLayout">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <motion.span key={c.key} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.2, ease: EASE }} className={cn("flex items-center gap-1", last ? "min-w-0" : "shrink-0")}>
              {i > 0 && <ChevronRight size={13} className="shrink-0 text-faint" />}
              <button
                disabled={last || !c.onClick}
                onClick={c.onClick}
                title={typeof c.label === "string" ? c.label : undefined}
                className={cn(
                  "flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-[12px] transition-colors",
                  last ? "font-semibold text-fg" : c.onClick ? "text-muted hover:bg-surface hover:text-fg" : "cursor-default text-muted",
                )}
              >
                <span className={cn("flex min-w-0 items-center gap-1.5", last ? "truncate" : "max-w-[16rem] truncate")}>{c.label}</span>
              </button>
            </motion.span>
          );
        })}
      </AnimatePresence>
    </nav>
  );
}

/** Pulsing placeholder block. */
export const Skeleton = ({ className, style }: { className?: string; style?: CSSProperties }) => <div className={cn("animate-pulse rounded-md bg-surface-2/70", className)} style={style} />;

/** Screen transition used by multi-screen tabs (Jenkins, Pull requests). */
export const screenMotion = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.22, ease: EASE } };
