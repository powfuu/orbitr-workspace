import { motion } from "framer-motion";
import { ArrowUpRight, KeyRound, Loader2, Lock } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { JiraLogo } from "./JiraLogo";
import { cleanSite, connect, useJira } from "../../features/jira/jira";

const TOKEN_PAGE = "https://id.atlassian.com/manage-profile/security/api-tokens";

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      {/* Not a <label>: a link inside one doesn't receive its click. */}
      <div className="mb-1.5 flex items-baseline justify-between font-mono text-[11px] text-muted">
        <span>{label}</span>
        {hint}
      </div>
      {children}
    </div>
  );
}

const input = "h-9 w-full rounded-md bg-bg px-3 font-mono text-[12.5px] text-fg outline-none ring-1 ring-line placeholder:text-faint focus:ring-fg/40";

/** First screen: site + email + API token. The token goes straight to the Keychain. */
export function JiraConnect() {
  const saved = useJira();
  const [site, setSite] = useState(saved.site);
  const [email, setEmail] = useState(saved.email);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const siteOk = /^[a-z0-9-]+\.atlassian\.net$/.test(cleanSite(site));
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const tokenOk = token.trim().length > 10;
  const ready = siteOk && emailOk && tokenOk;
  // Says what's still missing instead of leaving a silently disabled button.
  const missing = !site.trim() ? "your Jira site" : !siteOk ? "a site ending in .atlassian.net" : !emailOk ? "your Jira email" : !tokenOk ? "the API token" : null;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await connect(site, email, token);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-full place-items-center px-5 py-12">
      <motion.form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.2, 0, 0, 1] }}
        className="w-[440px] max-w-full rounded-xl bg-bg-2 p-7 ring-1 ring-line-soft shadow-[0_24px_64px_-24px_rgba(0,0,0,0.6)]"
      >
        <div className="mb-5 grid size-11 place-items-center rounded-xl bg-bg ring-1 ring-line-soft">
          <JiraLogo size={22} />
        </div>
        <h1 className="font-mono text-[18px] font-semibold tracking-tight text-fg">Connect Jira</h1>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
          Your issues, comments and sprints next to your agents. Orbitr only changes Jira when you do it yourself on an issue (status, sprint, points, labels, assignee, comments).
        </p>

        <div className="mt-6 space-y-4">
          <Field label="Site">
            <input className={input} value={site} onChange={(e) => setSite(e.target.value)} onBlur={() => site.trim() && setSite(cleanSite(site))} placeholder="yourcompany.atlassian.net" spellCheck={false} autoFocus aria-label="Jira site" />
          </Field>
          <Field label="Email">
            <input className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" type="email" spellCheck={false} aria-label="Jira email" />
          </Field>
          <Field
            label="API token"
            hint={
              <button type="button" onClick={() => void openUrl(TOKEN_PAGE).catch((e) => setError(`Couldn't open the browser: ${String(e)}`))} className="flex items-center gap-0.5 text-fg-2 hover:text-fg">
                create one <ArrowUpRight size={11} />
              </button>
            }
          >
            <input className={input} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste your Atlassian API token" type="password" autoComplete="off" aria-label="API token" />
          </Field>
        </div>

        {error && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 rounded-md bg-error/10 px-3 py-2 text-[12px] leading-relaxed text-error ring-1 ring-error/25">
            {error.replace(/^Error:\s*/, "")}
          </motion.div>
        )}

        <button
          type="submit"
          disabled={!ready || busy}
          className="mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-fg text-[13px] font-medium text-bg transition hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
          {busy ? "Checking…" : "Connect"}
        </button>
        {!busy && missing && (site || email || token) && <div className="mt-2 text-center text-[11.5px] text-muted">Add {missing} to continue.</div>}
        <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-faint">
          <Lock size={11} /> The token is stored in your macOS Keychain, never on disk.
        </div>
      </motion.form>
    </div>
  );
}
