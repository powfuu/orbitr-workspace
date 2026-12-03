import { motion } from "framer-motion";
import { ArrowUpRight, Check, CircleDot, GitMerge, KeyRound, Loader2, Lock, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { connect, useBitbucket } from "../../../features/bitbucket/bitbucket";
import type { BbUser, PrState, ReviewState } from "../../../features/bitbucket/bitbucketParse";
import { cn } from "../../../lib/cn";

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();

/** Avatar with initials fallback and an optional review badge. */
export function Avatar({ user, size = 24, state, className }: { user: BbUser; size?: number; state?: ReviewState; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span title={`${user.name}${state && state !== "pending" ? ` · ${state === "approved" ? "approved" : "requested changes"}` : ""}`} className={cn("relative inline-grid shrink-0 place-items-center rounded-full bg-surface-2 font-mono text-[9.5px] font-semibold text-fg-2 ring-1 ring-line", className)} style={{ width: size, height: size }}>
      {user.avatar && !broken ? <img src={user.avatar} alt="" className="size-full rounded-full object-cover" onError={() => setBroken(true)} /> : initials(user.name)}
      {state === "approved" && <span className="absolute -bottom-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-success text-bg ring-2 ring-bg"><Check size={8} strokeWidth={3.5} /></span>}
      {state === "changes" && <span className="absolute -bottom-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-warning text-bg ring-2 ring-bg"><X size={8} strokeWidth={3.5} /></span>}
    </span>
  );
}

const STATE: Record<PrState, { label: string; cls: string; icon: typeof CircleDot }> = {
  OPEN: { label: "Open", cls: "bg-success/12 text-success ring-success/30", icon: CircleDot },
  MERGED: { label: "Merged", cls: "bg-[#a371f7]/12 text-[#b48cf9] ring-[#a371f7]/30", icon: GitMerge },
  DECLINED: { label: "Declined", cls: "bg-error/10 text-error ring-error/30", icon: X },
  SUPERSEDED: { label: "Superseded", cls: "bg-surface text-muted ring-line", icon: X },
};
export function PrStateChip({ state, draft }: { state: PrState; draft?: boolean }) {
  const s = STATE[state];
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 font-mono text-[11px] font-medium ring-1", draft ? "bg-surface text-muted ring-line" : s.cls)}>
      <s.icon size={11} /> {draft ? "Draft" : s.label}
    </span>
  );
}

const TOKEN_PAGE = "https://id.atlassian.com/manage-profile/security/api-tokens";
const input = "h-9 w-full rounded-md bg-bg px-3 font-mono text-[12.5px] text-fg outline-none ring-1 ring-line placeholder:text-faint focus:ring-fg/40";

/** Connect card: Atlassian email + a Bitbucket API token (scoped). Token goes to the Keychain. */
export function BitbucketConnect() {
  const saved = useBitbucket();
  const [email, setEmail] = useState(saved.email);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = email.trim().length > 1 && !/\s/.test(email.trim()) && token.trim().length > 10;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await connect(email, token);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid h-full place-items-center overflow-y-auto px-5 py-10">
      <motion.form
        onSubmit={(e) => (e.preventDefault(), void submit())}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-[440px] max-w-full rounded-xl bg-bg-2 p-7 ring-1 ring-line-soft shadow-[0_24px_64px_-24px_rgba(0,0,0,0.6)]"
      >
        <div className="mb-5 grid size-11 place-items-center rounded-xl bg-bg ring-1 ring-line-soft"><BitbucketLogo size={22} /></div>
        <h1 className="font-mono text-[18px] font-semibold tracking-tight text-fg">Connect Bitbucket</h1>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">See, create, review and merge pull requests without leaving Orbitr. Nothing changes in Bitbucket unless you press a button.</p>
        <div className="mt-6 space-y-4">
          <div>
            <div className="mb-1.5 font-mono text-[11px] text-muted">Atlassian email <span className="text-faint">(or Bitbucket username for an app password)</span></div>
            <input className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" spellCheck={false} autoFocus />
          </div>
          <div>
            <div className="mb-1.5 flex items-baseline justify-between font-mono text-[11px] text-muted">
              <span>API token</span>
              <button type="button" onClick={() => void openUrl(TOKEN_PAGE).catch((e) => setError(String(e)))} className="flex items-center gap-0.5 text-fg-2 hover:text-fg">create one <ArrowUpRight size={11} /></button>
            </div>
            <input className={input} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste your Bitbucket API token" type="password" autoComplete="off" />
            <div className="mt-2 rounded-md bg-bg px-3 py-2 text-[11px] leading-relaxed text-muted ring-1 ring-line-soft">
              <b className="text-fg-2">Create API token with scopes</b> → app <b className="text-fg-2">Bitbucket</b> → tick: read:user, read:workspace, read:repository, read:pullrequest, write:pullrequest. (A Jira token won't work here.)
            </div>
          </div>
        </div>
        {error && <div className="mt-4 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}
        <button type="submit" disabled={!ready || busy} className="mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-fg text-[13px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />} {busy ? "Checking…" : "Connect"}
        </button>
        <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-faint"><Lock size={11} /> The token is stored in your macOS Keychain, never on disk.</div>
      </motion.form>
    </div>
  );
}

export function BitbucketLogo({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="#2684FF" d="M.778 1.213a.768.768 0 0 0-.768.892l3.263 19.81c.084.5.515.868 1.022.873H19.95a.772.772 0 0 0 .77-.646l3.27-20.03a.768.768 0 0 0-.768-.891zM14.52 15.53H9.522L8.17 8.466h7.561z" />
    </svg>
  );
}
