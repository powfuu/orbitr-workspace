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

const W = [38, 54, 30, 46, 62, 34, 50, 42, 58, 28];
/**
 * List placeholder shaped like the real rows: one card with dividers, an icon (or avatar), a name bar,
 * an optional second line and a short trailing bar; rows fade out down the list.
 */
export function RowSkeletons({ n = 8, avatar = false, twoLines = false }: { n?: number; avatar?: boolean; twoLines?: boolean }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: n }, (_, i) => (
        <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 - i * (0.7 / n) }} transition={{ delay: i * 0.03 }} className="flex items-center gap-3 rounded-lg bg-bg-2 px-5 py-3.5 ring-1 ring-line-soft">
          <Skeleton className={avatar ? "size-6 rounded-full" : "size-3.5 rounded"} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3" style={{ width: `${W[i % W.length]}%` }} />
            {twoLines && <Skeleton className="h-2.5" style={{ width: `${W[(i + 4) % W.length]! - 10}%` }} />}
          </div>
          <Skeleton className="h-2.5 w-12" />
        </motion.div>
      ))}
    </div>
  );
}

/** Code placeholder: gutter numbers + lines of varied length. */
export function CodeSkeleton({ lines = 18 }: { lines?: number }) {
  return (
    <div className="space-y-2 rounded-xl bg-bg-2 px-4 py-4 ring-1 ring-line-soft">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-2.5 w-6 opacity-50" />
          <Skeleton className="h-2.5" style={{ width: `${((i * 37) % 60) + 15}%`, marginLeft: `${(i % 4) * 16}px` }} />
        </div>
      ))}
    </div>
  );
}

/** Card placeholder for PR-like lists: avatar, title, meta line, chips. */
export function CardSkeletons({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: n }, (_, i) => (
        <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 - i * (0.6 / n) }} transition={{ delay: i * 0.04 }} className="flex gap-4 rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-3">
            <Skeleton className="h-3.5" style={{ width: `${W[i % W.length]! + 20}%` }} />
            <div className="flex gap-2">
              <Skeleton className="h-4 w-28 rounded" />
              <Skeleton className="h-4 w-20 rounded" />
            </div>
            <div className="flex gap-3">
              <Skeleton className="h-2.5 w-24" />
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="ml-auto h-2.5 w-20" />
            </div>
          </div>
        </motion.div>
      ))}
    </div>
  );
}
