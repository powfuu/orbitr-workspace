import type { LucideIcon } from "lucide-react";

/** Jira's mark (blue gradient), sized like a Lucide icon so it can stand in for one (tabs, sidebar). */
export function JiraLogo({ size = 16, className }: { size?: number | string; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <defs>
        <linearGradient id="jira-a" x1="98%" y1="0%" x2="58%" y2="42%">
          <stop offset="18%" stopColor="#0052CC" />
          <stop offset="100%" stopColor="#2684FF" />
        </linearGradient>
      </defs>
      <path fill="#2684FF" d="M23.01 0H11.46a5.22 5.22 0 0 0 5.21 5.21h2.13v2.06A5.22 5.22 0 0 0 24 12.48V1a1 1 0 0 0-.99-1Z" />
      <path fill="url(#jira-a)" d="M17.29 5.76H5.74a5.22 5.22 0 0 0 5.21 5.21h2.13v2.06a5.22 5.22 0 0 0 5.22 5.21V6.76a1 1 0 0 0-1-1Z" />
      <path fill="url(#jira-a)" d="M11.57 11.51H0a5.22 5.22 0 0 0 5.23 5.22h2.13v2.05A5.22 5.22 0 0 0 12.58 24V12.52a1 1 0 0 0-1.01-1.01Z" />
    </svg>
  );
}

/** For places typed as LucideIcon (tab descriptors). */
export const JiraIcon = JiraLogo as unknown as LucideIcon;
