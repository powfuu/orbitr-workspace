import { motion } from "framer-motion";
import { ArrowUpRight, KeyRound, Loader2, Lock } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { connect, useJenkins } from "../../features/jenkins/jenkins";
import { cleanUrl, validUrl } from "../../features/jenkins/jenkinsParse";
import { JenkinsIcon, VpnBadge } from "./JenkinsBits";

const input = "h-9 w-full rounded-md bg-bg px-3 font-mono text-[12.5px] text-fg outline-none ring-1 ring-line placeholder:text-faint focus:ring-fg/40";

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between font-mono text-[11px] text-muted">
        <span>{label}</span>
        {hint}
      </div>
      {children}
    </div>
  );
}

/** First screen: your Jenkins URL + user + API token (token goes to the Keychain). */
export function JenkinsConnect() {
  const saved = useJenkins();
  const [url, setUrl] = useState(saved.url);
  const [user, setUser] = useState(saved.user);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlOk = validUrl(cleanUrl(url));
  const ready = urlOk && !!user.trim() && token.trim().length > 8;
  const missing = !url.trim() ? "your Jenkins URL" : !urlOk ? "a URL like https://jenkins.yourcompany.com" : !user.trim() ? "your Jenkins user" : token.trim().length <= 8 ? "the API token" : null;
  // /me/ is whoever is signed in to Jenkins in the browser: no need to know the exact user id.
  const tokenPage = urlOk ? `${cleanUrl(url)}/me/security/` : null;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await connect(url, user, token);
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
        <div className="mb-5 flex items-center justify-between">
          <div className="grid size-11 place-items-center rounded-xl bg-bg ring-1 ring-line-soft">
            <JenkinsIcon size={20} className="text-fg" />
          </div>
          <VpnBadge />
        </div>
        <h1 className="font-mono text-[18px] font-semibold tracking-tight text-fg">Connect Jenkins</h1>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
          Deploy your branches, follow stages and logs live. Works with your company's Jenkins — Orbitr only starts or stops a build when you press the button.
        </p>

        <div className="mt-6 space-y-4">
          <Field label="Jenkins URL">
            <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => url.trim() && setUrl(cleanUrl(url))} placeholder="https://jenkins.yourcompany.com" spellCheck={false} autoFocus aria-label="Jenkins URL" />
          </Field>
          <Field label="User">
            <input className={input} value={user} onChange={(e) => setUser(e.target.value)} placeholder="your Jenkins username" spellCheck={false} autoComplete="off" aria-label="Jenkins user" />
          </Field>
          <Field label="API token" hint={
              <button
                type="button"
                disabled={!tokenPage}
                title={tokenPage ? "Opens your Jenkins user's Security page: API Token → Add new token → copy it here" : "Type your Jenkins URL first"}
                onClick={() => tokenPage && void openUrl(tokenPage).catch((e) => setError(`Couldn't open the browser: ${String(e)}`))}
                className="flex items-center gap-0.5 text-fg-2 hover:text-fg disabled:text-faint"
              >
                create one <ArrowUpRight size={11} />
              </button>
            }>
            <input className={input} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste your Jenkins API token" type="password" autoComplete="off" aria-label="API token" />
          </Field>
        </div>

        {error && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 rounded-md bg-error/10 px-3 py-2 text-[12px] leading-relaxed text-error ring-1 ring-error/25">
            {error.replace(/^Error:\s*/, "")}
          </motion.div>
        )}

        <button type="submit" disabled={!ready || busy} className="mt-6 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-fg text-[13px] font-medium text-bg transition hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
          {busy ? "Checking…" : "Connect"}
        </button>
        {tokenPage && !token && <div className="mt-2 text-center text-[11px] text-faint">"create one" opens Jenkins → API Token → Add new token → Generate → copy it here.</div>}
        {!busy && missing && (url || user || token) && <div className="mt-2 text-center text-[11.5px] text-muted">Add {missing} to continue.</div>}
        <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-faint">
          <Lock size={11} /> The token is stored in your macOS Keychain, never on disk.
        </div>
      </motion.form>
    </div>
  );
}
