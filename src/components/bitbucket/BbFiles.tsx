import { motion } from "framer-motion";
import { Check, Copy, FileText, Folder, GitCommitHorizontal, Loader2, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { bbPath, bbRef, commitFiles, commits, listDir, readFile, type RepoRef } from "../../features/bitbucket/bitbucketBrowse";
import type { BbEntry } from "../../features/bitbucket/bitbucketParse";
import { ONE_DARK, extOf, highlight } from "../../lib/syntax";
import { cn } from "../../lib/cn";
import { smallButton } from "../jira/JiraBits";
import { Skeleton } from "../ui/Breadcrumb";

const MAX_VIEW = 400_000;

/** Folder listing, or one file (view → edit → commit to a branch). */
export function FilesView({ repo, gitRef, path, file, branches }: { repo: RepoRef; gitRef: string; path: string; file: boolean; branches: string[] }) {
  return file ? <FileScreen key={`${gitRef}:${path}`} repo={repo} gitRef={gitRef} path={path} branches={branches} /> : <Dir repo={repo} gitRef={gitRef} path={path} />;
}

function Dir({ repo, gitRef, path }: { repo: RepoRef; gitRef: string; path: string }) {
  const [entries, setEntries] = useState<BbEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readme, setReadme] = useState<string | null>(null);
  useEffect(() => {
    setEntries(null);
    setError(null);
    setReadme(null);
    listDir(repo, gitRef, path).then((es) => {
      setEntries(es);
      const r = es.find((e) => !e.dir && /^readme(\.md|\.txt)?$/i.test(e.name));
      if (r) readFile(repo, gitRef, r.path).then((t) => setReadme(t.slice(0, 40_000)), () => undefined);
    }, (e) => (setError(String(e)), setEntries([])));
  }, [repo, gitRef, path]);

  if (!entries) return <div className="space-y-2">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>;
  return (
    <div className="space-y-6">
      {error && <div className="rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
      <div className="overflow-hidden rounded-xl ring-1 ring-line-soft">
        {entries.map((e, i) => (
          <motion.button
            key={e.path}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: Math.min(i, 20) * 0.01 }}
            onClick={() => bbPath(e.path, !e.dir)}
            className="flex w-full items-center gap-3 border-b border-line-soft bg-bg-2 px-5 py-2.5 text-left last:border-b-0 hover:bg-surface"
          >
            {e.dir ? <Folder size={14} className="shrink-0 text-[#4c8ef7]" /> : <FileText size={14} className="shrink-0 text-muted" />}
            <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-fg-2">{e.name}</span>
            {!e.dir && <span className="shrink-0 font-mono text-[10.5px] text-faint">{e.size < 1024 ? `${e.size} B` : `${(e.size / 1024).toFixed(1)} KB`}</span>}
          </motion.button>
        ))}
        {!entries.length && !error && <div className="bg-bg-2 px-5 py-6 text-center text-[12px] text-muted">Empty folder.</div>}
      </div>
      {readme && (
        <div className="rounded-xl bg-bg-2 p-6 ring-1 ring-line-soft">
          <div className="mb-3 flex items-center gap-1.5 font-mono text-[11px] text-faint"><FileText size={11} /> README</div>
          <div className="selectable whitespace-pre-wrap text-[13px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{readme}</div>
        </div>
      )}
    </div>
  );
}

function FileScreen({ repo, gitRef, path, branches }: { repo: RepoRef; gitRef: string; path: string; branches: string[] }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const ext = extOf(path);

  const load = () => {
    setText(null);
    readFile(repo, gitRef, path).then(setText, (e) => (setError(String(e)), setText("")));
  };
  useEffect(load, [repo, gitRef, path]); // eslint-disable-line react-hooks/exhaustive-deps

  if (text == null) return <div className="space-y-2">{Array.from({ length: 14 }, (_, i) => <Skeleton key={i} className="h-4" />)}</div>;
  const binary = text.includes("\u0000");
  const lines = text.slice(0, MAX_VIEW).split("\n");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted" title={path}>{path}</span>
        <span className="font-mono text-[11px] text-faint">{lines.length} lines</span>
        <button className={smallButton} onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)))}>{copied ? <Check size={11} /> : <Copy size={11} />} Copy</button>
        {!binary && !editing && <button className={smallButton} onClick={() => (setDraft(text), setEditing(true))}><Pencil size={11} /> Edit</button>}
      </div>
      {error && <div className="rounded-lg bg-error/10 px-4 py-3 text-[12.5px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
      {editing ? (
        <Editor repo={repo} gitRef={gitRef} path={path} original={text} draft={draft} setDraft={setDraft} branches={branches} onCancel={() => setEditing(false)} onDone={(branch) => (setEditing(false), branch !== gitRef ? bbRef(branch) : load(), bbPath(path, true))} />
      ) : binary ? (
        <div className="rounded-xl bg-bg-2 px-5 py-8 text-center text-[12px] text-muted ring-1 ring-line-soft">Binary file — open it in Bitbucket.</div>
      ) : (
        <pre className="selectable overflow-auto rounded-xl py-3 font-mono text-[12px] leading-[1.6] ring-1 ring-line-soft" style={{ background: ONE_DARK.bg, color: ONE_DARK.text }}>
          {lines.map((l, i) => (
            <div key={i} className="flex px-4">
              <span className="w-12 shrink-0 select-none pr-4 text-right" style={{ color: ONE_DARK.gutter }}>{i + 1}</span>
              <span className="whitespace-pre">{highlight(l, ext)}</span>
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

function Editor({ repo, gitRef, path, original, draft, setDraft, branches, onCancel, onDone }: {
  repo: RepoRef; gitRef: string; path: string; original: string; draft: string; setDraft: (s: string) => void; branches: string[]; onCancel: () => void; onDone: (branch: string) => void;
}) {
  const name = path.split("/").pop() ?? path;
  const [message, setMessage] = useState(`Update ${name}`);
  const [newBranch, setNewBranch] = useState(false);
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = draft !== original;
  const target = newBranch ? branch.trim() : gitRef;
  const clash = newBranch && branches.includes(target);
  const ready = changed && message.trim() && target && !clash;

  const commit = async () => {
    setBusy(true);
    setError(null);
    try {
      // A new branch name makes Bitbucket create it from the current branch's head with this commit.
      const parent = newBranch ? (await commits(repo, gitRef)).list[0]?.hash : undefined;
      await commitFiles(repo, target, message.trim(), { [path]: draft }, parent);
      onDone(target);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Tab inserts two spaces instead of leaving the editor.
          if (e.key === "Tab") {
            e.preventDefault();
            const t = e.currentTarget;
            const s = t.selectionStart;
            setDraft(draft.slice(0, s) + "  " + draft.slice(t.selectionEnd));
            requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = s + 2));
          }
        }}
        spellCheck={false}
        className="block h-[60vh] w-full resize-y rounded-xl px-4 py-3 font-mono text-[12px] leading-[1.6] outline-none ring-1 ring-line focus:ring-fg/40"
        style={{ background: ONE_DARK.bg, color: ONE_DARK.text, tabSize: 2 }}
      />
      <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
        <div className="mb-3 flex items-center gap-2 font-mono text-[11px] text-faint"><GitCommitHorizontal size={12} /> commit changes</div>
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Commit message" className="mb-3 h-9 w-full rounded-md bg-bg px-3 text-[13px] text-fg outline-none ring-1 ring-line focus:ring-fg/40" />
        <div className="mb-4 flex flex-wrap items-center gap-4 text-[12px] text-fg-2">
          <label className="flex items-center gap-2"><input type="radio" checked={!newBranch} onChange={() => setNewBranch(false)} className="accent-fg" /> Commit to <span className="font-mono">{gitRef}</span></label>
          <label className="flex items-center gap-2"><input type="radio" checked={newBranch} onChange={() => setNewBranch(true)} className="accent-fg" /> New branch</label>
          {newBranch && <input autoFocus value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="feature/my-change" className={cn("h-8 w-64 rounded-md bg-bg px-2.5 font-mono text-[12px] text-fg outline-none ring-1", clash ? "ring-error/50" : "ring-line focus:ring-fg/40")} />}
          {clash && <span className="text-[11.5px] text-error">That branch already exists.</span>}
        </div>
        {error && <div className="mb-3 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
        <div className="flex items-center gap-2">
          {!changed && <span className="text-[11.5px] text-muted">No changes yet.</span>}
          <button onClick={onCancel} className={cn(smallButton, "ml-auto")}><X size={11} /> Cancel</button>
          <button disabled={!ready || busy} onClick={() => void commit()} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Commit
          </button>
        </div>
      </div>
    </div>
  );
}
