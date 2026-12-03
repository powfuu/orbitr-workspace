import { motion } from "framer-motion";
import { ArrowDown, ArrowUp, GitPullRequest, Loader2, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPr, defaultReviewers, mainBranch, recentReviewers, type Repo } from "../../../features/bitbucket/bitbucket";
import { defaultDestination, titleFromBranch, type BbUser } from "../../../features/bitbucket/bitbucketParse";
import { branchService, gitMore, type Branch } from "../../../services/git";
import { cn } from "../../../lib/cn";
import { smallButton } from "../../jira/JiraBits";
import { BranchPicker } from "../../jenkins/BranchPicker";
import { Avatar } from "./PrBits";
import { ReviewerAdder } from "./ReviewerAdder";
import { Skeleton } from "../../ui/Breadcrumb";

const input = "w-full rounded-md bg-bg px-3 text-[13px] text-fg outline-none ring-1 ring-line placeholder:text-faint focus:ring-fg/40";

/** New pull request: source → destination, title, description, reviewers (default ones pre-added). */
export function PrCreate({ path, repo, onCreated, onCancel }: { path: string; repo: Repo; onCreated: (id: number) => void; onCancel: () => void }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [remote, setRemote] = useState<string[]>([]);
  const [main, setMain] = useState("master");
  const [source, setSource] = useState("");
  const [dest, setDest] = useState("");
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [reviewers, setReviewers] = useState<BbUser[]>([]);
  const [suggested, setSuggested] = useState<BbUser[]>([]);
  const [loadingReviewers, setLoadingReviewers] = useState(true);
  const [closeSource, setCloseSource] = useState(false);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [defaults, setDefaults] = useState<BbUser[]>([]);

  const loadBranches = () =>
    Promise.all([branchService.list(path), gitMore.remoteBranches(path).catch(() => [])]).then(([bs, rs]) => {
      setBranches(bs);
      setRemote(rs.map((r) => r.replace(/^[^/]+\//, "")).filter((r) => r !== "HEAD"));
      return bs;
    });

  useEffect(() => {
    void Promise.all([loadBranches(), mainBranch(repo).catch(() => "master")]).then(([bs, m]) => {
      setMain(m);
      const cur = bs.find((b) => b.current)?.name ?? "";
      setSource(cur);
      setDest(defaultDestination(cur, [...bs.map((b) => b.name)], m));
    });
    defaultReviewers(repo).then((r) => (setReviewers(r), setDefaults(r)), () => undefined).finally(() => setLoadingReviewers(false));
    recentReviewers(repo).then(setSuggested, () => undefined);
  }, [path, repo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!titleTouched && source) setTitle(titleFromBranch(source));
  }, [source, titleTouched]);

  const all = useMemo(() => [...new Set([...branches.map((b) => b.name), ...remote])], [branches, remote]);
  const src = branches.find((b) => b.name === source);
  const onRemote = remote.includes(source);
  const notPushed = !!source && !onRemote;
  const ahead = src?.ahead ?? 0;
  const ready = !!source && !!dest && source !== dest && title.trim().length > 0 && !notPushed;

  const push = async () => {
    setBusy("push");
    setError(null);
    try {
      await gitMore.pushBranch(path, source);
      await loadBranches();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    setBusy("create");
    setError(null);
    try {
      const pr = await createPr(repo, { title: title.trim(), description, source, destination: dest, reviewers: reviewers.map((r) => r.uuid), closeSource, draft });
      onCreated(pr.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const groups = (cur?: string) => [
    ...(cur ? [{ label: "current branch", icon: "local" as const, items: [cur] }] : []),
    { label: "main", icon: "remote" as const, items: [main, "develop"].filter((b) => all.includes(b)) },
    { label: "local", icon: "local" as const, items: branches.map((b) => b.name) },
    { label: "remote", icon: "remote" as const, items: remote },
  ];
  const current = branches.find((b) => b.current)?.name;

  return (
    <div className="mx-auto w-full max-w-3xl px-8 py-10">
      <div className="mb-8 flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-xl bg-bg-2 ring-1 ring-line-soft"><GitPullRequest size={18} className="text-fg" /></div>
        <div>
          <h1 className="font-mono text-[16px] font-semibold text-fg">New pull request</h1>
          <div className="font-mono text-[11px] text-faint">{repo.workspace}/{repo.repo}</div>
        </div>
        <button onClick={onCancel} className={cn(smallButton, "ml-auto")}><X size={12} /></button>
      </div>

      <div className="space-y-6">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <div>
            <div className="mb-1.5 font-mono text-[11px] text-muted">from</div>
            <BranchPicker value={source} onChange={setSource} groups={groups(current)} current={current} />
          </div>
          <div className="hidden pb-2.5 text-faint sm:block">→</div>
          <div>
            <div className="mb-1.5 font-mono text-[11px] text-muted">into</div>
            <BranchPicker value={dest} onChange={setDest} groups={groups()} current={current} />
          </div>
        </div>
        {source && source === dest && <div className="text-[12px] text-warning">Source and destination are the same branch.</div>}
        {notPushed && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-3 rounded-lg bg-warning/10 px-3.5 py-2.5 text-[12px] text-warning ring-1 ring-warning/25">
            <ArrowUp size={14} /> <span className="flex-1"><span className="font-mono">{source}</span> isn't on Bitbucket yet.</span>
            <button disabled={!!busy} onClick={() => void push()} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85">
              {busy === "push" ? <Loader2 size={12} className="animate-spin" /> : <ArrowUp size={12} />} Push branch
            </button>
          </motion.div>
        )}
        {!notPushed && ahead > 0 && (
          <div className="flex items-center gap-3 rounded-lg bg-surface px-3.5 py-2.5 text-[12px] text-fg-2 ring-1 ring-line-soft">
            <ArrowDown size={14} className="rotate-180" /> <span className="flex-1">{ahead} local commit{ahead === 1 ? "" : "s"} not pushed — they won't be in the PR.</span>
            <button disabled={!!busy} onClick={() => void push()} className={smallButton}>{busy === "push" ? <Loader2 size={12} className="animate-spin" /> : <ArrowUp size={12} />} Push</button>
          </div>
        )}

        <div>
          <div className="mb-1.5 font-mono text-[11px] text-muted">title</div>
          <input value={title} onChange={(e) => (setTitle(e.target.value), setTitleTouched(true))} className={cn(input, "h-10 font-medium")} placeholder="What does this change?" />
        </div>
        <div>
          <div className="mb-1.5 font-mono text-[11px] text-muted">description</div>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={6} className={cn(input, "resize-y py-2.5 leading-relaxed")} placeholder="Context, how to test, screenshots… (Markdown)" />
        </div>

        <div className="rounded-xl bg-bg-2 p-5 ring-1 ring-line-soft">
          <div className="mb-4 flex items-center gap-2 font-mono text-[11px] text-muted">
            reviewers{reviewers.length ? ` ${reviewers.length}` : ""}
            <span className="text-faint">· default reviewers are added for you</span>
            {reviewers.length > 1 && (
              <button onClick={() => setReviewers([])} className="ml-auto font-sans text-[12px] text-error hover:underline">Remove all</button>
            )}
          </div>
          {loadingReviewers ? (
            <div className="flex flex-wrap gap-2.5">
              {[150, 190, 130, 170, 160].map((w, i) => (
                <div key={i} className="flex h-8 items-center gap-2 rounded-full bg-bg pl-1 pr-3 ring-1 ring-line-soft">
                  <Skeleton className="size-6 rounded-full" />
                  <Skeleton className="h-3" style={{ width: w - 50 }} />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              {!reviewers.length && (
                <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="flex w-full items-center gap-3 rounded-lg border border-dashed border-line px-4 py-3.5 text-[12.5px] text-muted">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-faint"><Users size={15} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-fg-2">No reviewers yet</span>
                    <span className="block text-[11.5px] text-faint">This repo has no default reviewers. Add who should review it.</span>
                  </span>
                </motion.div>
              )}
              {reviewers.map((r) => (
                <motion.span layout key={r.uuid} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex h-8 max-w-full items-center gap-2 rounded-full bg-bg pl-1 pr-2.5 text-[12px] text-fg-2 ring-1 ring-line-soft">
                  <Avatar user={r} size={24} /> <span className="truncate">{r.name}</span>
                  <button onClick={() => setReviewers(reviewers.filter((x) => x.uuid !== r.uuid))} className="shrink-0 text-faint hover:text-error"><X size={12} /></button>
                </motion.span>
              ))}
              <ReviewerAdder workspace={repo.workspace} selected={reviewers} suggested={[...defaults, ...suggested]} onAdd={(u) => setReviewers([...reviewers, u])} />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[12px] text-fg-2">
          <label className="flex items-center gap-2"><input type="checkbox" checked={closeSource} onChange={(e) => setCloseSource(e.target.checked)} className="accent-fg" /> Delete source branch after merge</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} className="accent-fg" /> Draft</label>
        </div>

        {error && <div className="rounded-md bg-error/10 px-3 py-2 text-[12px] text-error ring-1 ring-error/25">{error.replace(/^Error:\s*/, "")}</div>}
        <div className="flex items-center gap-2 border-t border-line-soft pt-5">
          <button onClick={onCancel} className={smallButton}>Cancel</button>
          <motion.button whileTap={{ scale: 0.97 }} disabled={!ready || !!busy} onClick={() => void create()} className="ml-auto flex h-8 items-center gap-1.5 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint">
            {busy === "create" ? <Loader2 size={13} className="animate-spin" /> : <GitPullRequest size={13} />} Create pull request
          </motion.button>
        </div>
      </div>
    </div>
  );
}
