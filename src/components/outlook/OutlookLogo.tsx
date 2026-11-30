import type { LucideIcon } from "lucide-react";

/** Outlook-style mark (blue envelope with an "O"), sized like a Lucide icon. */
export function OutlookLogo({ size = 16, className }: { size?: number | string; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="8" y="4" width="15" height="16" rx="2" fill="#28A8EA" />
      <path d="M8 9l7.5 5L23 9v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z" fill="#0078D4" />
      <rect x="1" y="6" width="12" height="12" rx="2" fill="#0F6CBD" />
      <ellipse cx="7" cy="12" rx="3" ry="3.4" fill="none" stroke="#fff" strokeWidth="1.8" />
    </svg>
  );
}

export const OutlookIcon = OutlookLogo as unknown as LucideIcon;
