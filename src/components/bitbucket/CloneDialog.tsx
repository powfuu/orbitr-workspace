import { AnimatePresence, motion } from "framer-motion";
import { Check, Download, Folder, FolderOpen, FolderGit2, Loader2, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { cloneRepo, type RepoRef } from "../../features/bitbucket/bitbucketBrowse";
import { useWorkspaces } from "../../stores/workspaceStore";
import { useTabs } from "../../stores/tabStore";
import { cn } from "../../lib/cn";
import { smallButton } from "../jira/JiraBits";
import { Select } from "../ui/Select";

const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");
const parentOf = (p: string) => p.replace(/\/[^/]+\/?$/, "");

/** Clone: where (folders your projects already live in, or browse), folder name, branch; live progress; then open it. */
export function CloneDialog({ repo, branches, onClose }: { repo: RepoRef; branches: string[]; onClose: () => void }) {
  const projects = useWorkspaces((s) => s.projects);
  // Parent folders of your projects, most used first.
  const places = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of Object.values(projects)) n.set(parentOf(p.path), (n.get(parentOf(p.path)) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, 6);
  }, [projects]);
  const [parent, setParent] = useState(places[0] ?? "");
  const [name, setName] = useState(repo.slug);
  const [branch, setBranch] = useState(repo.mainBranch);
  const [addProject, setAddProject] = useState(true);
  const [state, setState] = useState<"form" | "cloning" | "done">("form");
  const [progress, setProgress] = useState<{ phase: string; percent: number }>({ phase: "Connecting", percent: 0 });
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const nameOk = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name);
  const ready = !!parent && nameOk;

  useEffect(() => {
    const un = listen<{ phase: string; percent: number }>("bitbucket-clone-progress", (e) => setProgress(e.payload));
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && state !== "cloning" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [state, onClose]);

  const browse = async () => {
    const p = await pickFolder({ directory: true, multiple: false, title: "Clone into…", defaultPath: parent || undefined });
    if (typeof p === "string") setParent(p);
  };
  const clone = async () => {
    setState("cloning");
    setError(null);
    setProgress({ phase: "Connecting", percent: 0 });
    try {
      const p = await cloneRepo(repo, parent, name, branch !== repo.mainBranch ? branch : undefined);
      setPath(p);
      if (addProject) {
        const id = useWorkspaces.getState().addProject(p);
        useTabs.getState().open({ type: "project", id });
        onClose();
        return;
      }
      setState("done");
    } catch (e) {
      setError(String(e));
      setState("form");
    }
  };

  return createPortal(
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-6 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && state !== "cloning" && onClose()}>
      <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }} className="w-[520px] max-w-full rounded-2xl bg-bg-2 p-7 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.7)] ring-1 ring-line">
        <div className="mb-6 flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-bg ring-1 ring-line-soft"><Download size={19} className="text-fg" /></div>
          <div className="min-w-0 flex-1">
            <h2 className="font-mono text-[16px] font-semibold text-fg">Clone repository</h2>
            <div className="truncate font-mono text-[11.5px] text-faint">{repo.workspace}/{repo.slug}</div>
          </div>
          {state !== "cloning" && <button onClick={onClose} className={smallButton}><X size={12} /></button>}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {state === "cloning" ? (
            <motion.div key="p" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-4">
              <div className="mb-2 flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-2 text-fg-2"><Loader2 size={13} className="animate-spin" /> {progress.phase}…</span>
                <span className="font-mono text-faint">{progress.percent}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-bg ring-1 ring-line-soft">
                <motion.div className="h-full rounded-full bg-fg" animate={{ width: `${Math.max(4, progress.percent)}%` }} transition={{ duration: 0.25 }} />
              </div>
              <div className="mt-3 truncate font-mono text-[11px] text-faint">{home(parent)}/{name}</div>
            </motion.div>
          ) : state === "done" ? (
            <motion.div key="d" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="py-2 text-center">
              <div className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-success/15 text-success"><Check size={20} /></div>
              <div className="text-[13px] text-fg">Cloned into <span className="font-mono">{home(path)}</span></div>
              <div className="mt-5 flex justify-center gap-2">
                <button onClick={onClose} className={smallButton}>Close</button>
                <button onClick={() => (useTabs.getState().open({ type: "project", id: useWorkspaces.getState().addProject(path) }), onClose())} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85"><FolderGit2 size={12} /> Open as project</button>
              </div>
            </motion.div>
          ) : (
            <motion.div key="f" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-5">
              <div>
                <div className="mb-2 font-mono text-[11px] text-muted">location</div>
                <div className="space-y-1.5">
                  {places.map((p) => (
                    <button key={p} onClick={() => setParent(p)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left ring-1 transition", parent === p ? "bg-fg text-bg ring-fg" : "text-fg-2 ring-line-soft hover:bg-surface")}>
                      <Folder size={13} className="shrink-0 opacity-70" /> <span className="min-w-0 truncate font-mono text-[12px]">{home(p)}</span>
                      {parent === p && <Check size={13} className="ml-auto shrink-0" />}
                    </button>
                  ))}
                  {parent && !places.includes(parent) && (
                    <div className="flex items-center gap-2.5 rounded-lg bg-fg px-3 py-2 text-bg ring-1 ring-fg"><Folder size={13} className="shrink-0 opacity-70" /> <span className="min-w-0 truncate font-mono text-[12px]">{home(parent)}</span><Check size={13} className="ml-auto shrink-0" /></div>
                  )}
                  <button onClick={() => void browse()} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12px] text-muted ring-1 ring-dashed ring-line hover:text-fg">
                    <FolderOpen size={13} /> Choose another folder…
                  </button>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 font-mono text-[11px] text-muted">folder name</div>
                  <input value={name} onChange={(e) => setName(e.target.value)} className={cn("h-9 w-full rounded-md bg-bg px-3 font-mono text-[12px] text-fg outline-none ring-1", nameOk ? "ring-line focus:ring-fg/40" : "ring-error/50")} />
                </div>
                <div>
                  <div className="mb-1.5 font-mono text-[11px] text-muted">branch</div>
                  <Select ariaLabel="Branch" value={branch} onChange={setBranch} options={(branches.length ? branches : [repo.mainBranch]).map((b) => ({ value: b, label: b }))} className="w-full" searchable />
                </div>
              </div>
              <label className="flex items-center gap-2 text-[12px] text-fg-2"><input type="checkbox" checked={addProject} onChange={(e) => setAddProject(e.target.checked)} className="accent-fg" /> Add it as a project and open it</label>
              {parent && <div className="truncate rounded-md bg-bg px-3 py-2 font-mono text-[11px] text-faint ring-1 ring-line-soft">→ {home(parent)}/{name}</div>}
              {error && <div className="rounded-md bg-error/10 px-3 py-2 text-[12px] leading-relaxed text-error ring-1 ring-error/25 [overflow-wrap:anywhere] whitespace-pre-wrap">{error.replace(/^Error:\s*/, "")}</div>}
              <div className="flex justify-end gap-2 border-t border-line-soft pt-5">
                <button onClick={onClose} className={smallButton}>Cancel</button>
                <button disabled={!ready} onClick={() => void clone()} className="flex h-7 items-center gap-1.5 rounded-md bg-fg px-3 font-mono text-[11px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface-2 disabled:text-faint"><Download size={12} /> Clone</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
