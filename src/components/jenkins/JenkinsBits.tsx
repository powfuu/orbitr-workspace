import { Rocket, Shield, ShieldOff, type LucideIcon } from "lucide-react";
import type { BuildState } from "../../features/jenkins/jenkinsParse";
import { useJenkins } from "../../features/jenkins/jenkins";
import { cn } from "../../lib/cn";

export const JenkinsIcon = Rocket as LucideIcon;

/** VPN ON / OFF pill (live: checked every few seconds). */
export function VpnBadge({ className }: { className?: string }) {
  const vpn = useJenkins((s) => s.vpn);
  if (vpn == null) return null;
  const Icon = vpn ? Shield : ShieldOff;
  return (
    <span
      title={vpn ? "A VPN tunnel is up" : "No VPN tunnel detected — a company Jenkins usually needs it"}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full px-2 font-mono text-[10px] font-semibold tracking-wide ring-1",
        vpn ? "bg-success/12 text-success ring-success/30" : "bg-error/10 text-error ring-error/30",
        className,
      )}
    >
      <Icon size={10} /> VPN {vpn ? "ON" : "OFF"}
    </span>
  );
}

const DOT: Record<BuildState, string> = {
  success: "bg-success",
  failed: "bg-error",
  unstable: "bg-warning",
  aborted: "bg-faint",
  running: "bg-[#4c8ef7] animate-pulse",
  none: "bg-line",
};
export const StateDot = ({ state, className }: { state: BuildState; className?: string }) => <span className={cn("inline-block size-2 shrink-0 rounded-full", DOT[state], className)} />;

export const STATE_LABEL: Record<BuildState, string> = { success: "Success", failed: "Failed", unstable: "Unstable", aborted: "Aborted", running: "Running", none: "Not built" };
