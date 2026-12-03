import { motion } from "framer-motion";
import { FileText, GitBranch, GitCommitHorizontal, Loader2, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { bbCommit, bbRef, bbView, createBranch, type RepoRef } from "../../features/bitbucket/bitbucketBrowse";
import type { BbBranch } from "../../features/bitbucket/bitbucketParse";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { smallButton } from "../jira/JiraBits";
import { Skeleton } from "../ui/Breadcrumb";
import { Select } from "../ui/Select";

/** Branches (newest first): browse files or history at each one, create a branch. No deleting. */
export function BranchesView({ repo, branches, onChanged }: { repo: RepoRef; branches: BbBranch[]; onChanged: () => void }) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState(repo.mainBranch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useMemo(() => branches.filter((b) => b.name.toLowerCase().includes(q.toLowerCase())), [branches, q]);
  const create = async () => {
    const base = branches.find((b) => b.name === from);
    if (!base) return;
    setBusy(true);
    setError(null);
    try {
      await createBranch(repo, name.trim(), base.hash);
      setCreating(false);
      setName("");
      onChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${branches.length} branches`} className="h-9 min-w-0 flex-1 rounded-md bg-bg-2 px-3 font-mono text-[12px] text-fg outline-none ring-1 ring-line focus:ring-fg/40" />
        <button onClick={() => setCreating(!creating)} className="flex h-8 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85"><Plus size={13} /> New branch</button>
      </div>
      {creating && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <div className="flex flex-wrap items-center gap-3">
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="feature/UAPM-123-name" className="h-9 w-72 rounded-md bg-bg px-3 font-mono text-[12px] text-fg outline-none ring-1 ring-line focus:ring-fg/40" />
            <span className="text-[12px] text-muted">from</span>
            <Select ariaLabel="Base branch" value={from} onChange={setFrom} options={branches.map((b) => ({ value: b.name, label: b.name }))} className="w-60" searchable />
            <button disabled={!name.trim() || busy || branches.some((b) => b.name === name.trim())} onClick={() => void create()} className="ml-auto flex h-8 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <GitBranch size={13} />} Create
            </button>
          </div>
          {error && <div className="mt-3 rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25 [overflow-wrap:anywhere]">{error.replace(/^Error:\s*/, "")}</div>}
        </motion.div>
      )}
      {!branches.length ? (
        <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
      ) : (
        <div className="overflow-hidden rounded-xl ring-1 ring-line-soft">
          {shown.map((b, i) => (
            <motion.div key={b.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i, 20) * 0.01 }} className="group flex items-center gap-4 border-b border-line-soft bg-bg-2 px-5 py-3 last:border-b-0 hover:bg-surface">
              <GitBranch size={14} className={cn("shrink-0", b.name === repo.mainBranch ? "text-success" : "text-muted")} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-mono text-[12.5px] text-fg">{b.name}</span>
                  {b.name === repo.mainBranch && <span className="shrink-0 rounded bg-fg px-1.5 text-[9.5px] font-semibold text-bg">MAIN</span>}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted">{b.message} · {b.author} · {timeAgo(b.date)}</span>
              </span>
              <span className="flex shrink-0 gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                <button className={smallButton} onClick={() => (bbRef(b.name), bbView("files"))}><FileText size={11} /> Files</button>
                <button className={smallButton} onClick={() => (bbRef(b.name), bbView("commits"), bbCommit(null))}><GitCommitHorizontal size={11} /> Commits</button>
              </span>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
