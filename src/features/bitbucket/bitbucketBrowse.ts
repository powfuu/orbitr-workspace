import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { useBitbucket } from "./bitbucket";
import { parseBranch, parseCommit, parseEntries, parseRepo, type BbBranch, type BbCommit, type BbEntry, type BbRepo } from "./bitbucketParse";

/** Bitbucket tab: browse workspaces → repos → files / commits / branches / PRs; clone; commit edits. Same session as the PR tab. */

export interface RepoRef {
  workspace: string;
  slug: string;
  name: string;
  mainBranch: string;
}
export type RepoView = "files" | "commits" | "branches" | "prs";
export interface BbNav {
  repo: RepoRef | null;
  view: RepoView;
  ref: string;
  /** Folder or file inside the repo ("" = root). */
  path: string;
  /** True when `path` is a file. */
  file: boolean;
  commit: string | null;
  pr: { id: number; title: string } | null;
}
const HOME: BbNav = { repo: null, view: "files", ref: "", path: "", file: false, commit: null, pr: null };

interface State {
  nav: BbNav;
  openRepos: RepoRef[];
  workspace: string;
}
export const useBbBrowse = create<State>()(persist((): State => ({ nav: HOME, openRepos: [], workspace: "" }), { ...persistOptions, name: "orbitr.bitbucket-browse" }));

const navTo = (p: Partial<BbNav>) => useBbBrowse.setState((s) => ({ nav: { ...s.nav, ...p } }));
export const bbHome = () => useBbBrowse.setState({ nav: HOME });
export const bbView = (view: RepoView) => navTo({ view, path: "", file: false, commit: null, pr: null });
export const bbPath = (path: string, file = false) => navTo({ view: "files", path, file, commit: null, pr: null });
export const bbRef = (ref: string) => navTo({ ref, path: "", file: false });
export const bbCommit = (commit: string | null) => navTo({ view: "commits", commit });
export const bbPr = (pr: { id: number; title: string } | null) => navTo({ view: "prs", pr });

export function openBbRepo(r: RepoRef) {
  const ref = { workspace: r.workspace, slug: r.slug, name: r.name, mainBranch: r.mainBranch };
  useBbBrowse.setState((s) => ({
    nav: s.nav.repo?.slug === r.slug && s.nav.repo.workspace === r.workspace ? s.nav : { ...HOME, repo: ref, ref: r.mainBranch },
    openRepos: s.openRepos.some((x) => x.slug === r.slug && x.workspace === r.workspace) ? s.openRepos : [...s.openRepos, ref],
  }));
  openBitbucket();
}
export function closeBbRepo(r: RepoRef) {
  useBbBrowse.setState((s) => ({
    openRepos: s.openRepos.filter((x) => !(x.slug === r.slug && x.workspace === r.workspace)),
    nav: s.nav.repo?.slug === r.slug && s.nav.repo.workspace === r.workspace ? HOME : s.nav,
  }));
}
export function openBitbucket() {
  void import("../../stores/tabStore").then(({ useTabs }) => useTabs.getState().open({ type: "bitbucket" }));
}

// ---- API ----

const send = (path: string) => invoke<string>("bitbucket_send", { email: useBitbucket.getState().email, method: "GET", path, body: null });
const post = (path: string, body: unknown) => invoke<string>("bitbucket_send", { email: useBitbucket.getState().email, method: "POST", path, body: JSON.stringify(body) });
const json = async <T,>(path: string) => JSON.parse(await send(path)) as T;
const enc = encodeURIComponent;
const base = (r: RepoRef) => `repositories/${enc(r.workspace)}/${enc(r.slug)}`;
const encPath = (p: string) => p.split("/").filter(Boolean).map(enc).join("/");
/** Bitbucket's "next" link → the path to request (it only ever points back at the API). */
const nextPath = (next?: string) => (next?.startsWith("https://api.bitbucket.org/2.0/") ? next.slice("https://api.bitbucket.org/2.0/".length) : null);
/** Follows "next" links (cursor or page based) up to `max` pages. */
async function all<T>(first: string, max: number): Promise<T[]> {
  const out: T[] = [];
  let path: string | null = first;
  for (let i = 0; path && i < max; i++) {
    const r: { values: T[]; next?: string } = await json(path);
    out.push(...r.values);
    path = nextPath(r.next);
  }
  return out;
}

export async function workspaces(): Promise<{ slug: string; name: string }[]> {
  type W = { slug?: string; name?: string };
  const r = await json<{ values: ({ workspace?: W } & W)[] }>("user/workspaces?pagelen=100").catch(() => json<{ values: W[] }>("workspaces?role=member&pagelen=100"));
  return r.values.map((v) => ("workspace" in v && v.workspace ? v.workspace : v)).map((w) => ({ slug: w.slug ?? "", name: w.name ?? w.slug ?? "" })).filter((w) => w.slug);
}

/** All repos of a workspace (up to 500), most recently updated first. */
export async function repos(workspace: string): Promise<BbRepo[]> {
  return (await all<Parameters<typeof parseRepo>[0]>(`repositories/${enc(workspace)}?pagelen=100&sort=-updated_on`, 5)).map(parseRepo);
}

export async function branches(r: RepoRef): Promise<BbBranch[]> {
  const res = await json<{ values: Parameters<typeof parseBranch>[0][] }>(`${base(r)}/refs/branches?pagelen=100&sort=-target.date`);
  return res.values.map(parseBranch);
}
export const createBranch = (r: RepoRef, name: string, hash: string) => post(`${base(r)}/refs/branches`, { name, target: { hash } });

/** One page of history; pass the previous result's `next` to continue. */
export async function commits(r: RepoRef, ref: string, next?: string | null): Promise<{ list: BbCommit[]; next: string | null }> {
  const res = await json<{ values: Parameters<typeof parseCommit>[0][]; next?: string }>(next ?? `${base(r)}/commits/${enc(ref)}?pagelen=30`);
  return { list: res.values.map(parseCommit), next: nextPath(res.next) };
}
export const commit = async (r: RepoRef, hash: string) => parseCommit(await json(`${base(r)}/commit/${enc(hash)}`));
export const commitDiff = (r: RepoRef, hash: string) => send(`${base(r)}/diff/${enc(hash)}`);

export async function listDir(r: RepoRef, ref: string, path: string): Promise<BbEntry[]> {
  return parseEntries(await all<Parameters<typeof parseEntries>[0][number]>(`${base(r)}/src/${enc(ref)}/${encPath(path)}${path ? "/" : ""}?pagelen=100`, 10));
}
export const readFile = (r: RepoRef, ref: string, path: string) => send(`${base(r)}/src/${enc(ref)}/${encPath(path)}`);

/** Commits edited files to a branch (needs write:repository). */
/** `parent`: commit to start from (needed when `branch` is new, so it branches off what you were viewing). */
export const commitFiles = (r: RepoRef, branch: string, message: string, files: Record<string, string>, parent?: string) =>
  invoke<void>("bitbucket_commit", { email: useBitbucket.getState().email, workspace: r.workspace, repo: r.slug, branch, message, files, parent: parent ?? null });

/** Clones into `parent/<slug>`; returns the folder. */
export const cloneRepo = (r: RepoRef, parent: string, name?: string, branch?: string) =>
  invoke<string>("bitbucket_clone", { email: useBitbucket.getState().email, workspace: r.workspace, repo: r.slug, parent, name: name || null, branch: branch || null });

export interface BbProject {
  key: string;
  name: string;
  description: string;
}
/** Projects of a workspace (one quick call; their repos load when you open one). */
export async function projects(workspace: string): Promise<BbProject[]> {
  const raw = await all<{ key?: string; name?: string; description?: string }>(`workspaces/${enc(workspace)}/projects?pagelen=100`, 5);
  return raw.map((p) => ({ key: p.key ?? "", name: p.name ?? p.key ?? "", description: p.description ?? "" })).filter((p) => p.key).sort((a, b) => a.name.localeCompare(b.name));
}
/** Repos of one project, most recently updated first. */
export async function projectRepos(workspace: string, key: string): Promise<BbRepo[]> {
  const q = enc(`project.key="${key.replace(/"/g, "")}"`);
  return (await all<Parameters<typeof parseRepo>[0]>(`repositories/${enc(workspace)}?q=${q}&pagelen=100&sort=-updated_on`, 5)).map(parseRepo);
}
/** Server-side search by name across the workspace (first 50). */
export async function searchRepos(workspace: string, text: string): Promise<BbRepo[]> {
  const q = enc(`name~"${text.replace(/"/g, "")}"`);
  return (await json<{ values: Parameters<typeof parseRepo>[0][] }>(`repositories/${enc(workspace)}?q=${q}&pagelen=50&sort=-updated_on`)).values.map(parseRepo);
}
