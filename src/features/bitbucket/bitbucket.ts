import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { remoteService } from "../../services/git";
import { commentThreads, parseChecks, parseDiffstat, parsePr, parseUser, repoFromRemote, type BbPr, type BbUser } from "./bitbucketParse";

/** Bitbucket Cloud pull requests: connection (token in the Keychain) and the calls the PR tab makes. */

interface Persisted {
  email: string;
  me: BbUser | null;
}
export const useBitbucket = create<Persisted>()(persist((): Persisted => ({ email: "", me: null }), { ...persistOptions, name: "orbitr.bitbucket" }));

type Method = "GET" | "POST" | "DELETE";
const raw = (method: Method, path: string, body?: unknown) => invoke<string>("bitbucket_send", { email: useBitbucket.getState().email, method, path, body: body === undefined ? null : JSON.stringify(body) });
const json = async <T,>(method: Method, path: string, body?: unknown) => {
  const t = await raw(method, path, body);
  return (t ? JSON.parse(t) : null) as T;
};

export async function connect(email: string, token: string) {
  email = email.trim();
  const me = JSON.parse(await invoke<string>("bitbucket_connect", { email, token: token.trim() }));
  useBitbucket.setState({ email, me: parseUser(me) });
}
export async function disconnect() {
  await invoke("bitbucket_disconnect", { email: useBitbucket.getState().email }).catch(() => undefined);
  useBitbucket.setState({ me: null });
}

export interface Repo {
  workspace: string;
  repo: string;
}
/** The Bitbucket repo of a local project (from its git remotes), or null. */
export async function repoOf(path: string): Promise<Repo | null> {
  const remotes = await remoteService.list(path).catch(() => []);
  const origin = remotes.find((r) => r.name === "origin") ?? remotes[0];
  for (const r of [origin, ...remotes]) {
    const x = r && repoFromRemote(r.url);
    if (x) return x;
  }
  return null;
}

const base = (r: Repo) => `repositories/${encodeURIComponent(r.workspace)}/${encodeURIComponent(r.repo)}`;
const enc = encodeURIComponent;

export type PrFilter = "open" | "mine" | "review" | "merged" | "declined";
export async function listPrs(r: Repo, filter: PrFilter): Promise<BbPr[]> {
  const me = useBitbucket.getState().me?.uuid ?? "";
  const q = {
    open: `state="OPEN"`,
    mine: `state="OPEN" AND author.uuid="${me}"`,
    review: `state="OPEN" AND reviewers.uuid="${me}"`,
    merged: `state="MERGED"`,
    declined: `state="DECLINED"`,
  }[filter];
  const res = await json<{ values: Parameters<typeof parsePr>[0][] }>("GET", `${base(r)}/pullrequests?q=${enc(q)}&sort=-updated_on&pagelen=50&fields=${enc("+values.participants,+values.reviewers,-values.summary,-values.rendered")}`);
  return res.values.map(parsePr);
}

export const getPr = async (r: Repo, id: number) => parsePr(await json("GET", `${base(r)}/pullrequests/${id}`));
export const prComments = async (r: Repo, id: number) => commentThreads((await json<{ values: Parameters<typeof commentThreads>[0] }>("GET", `${base(r)}/pullrequests/${id}/comments?pagelen=100`)).values);
export const prFiles = async (r: Repo, id: number) => parseDiffstat((await json<{ values: Parameters<typeof parseDiffstat>[0] }>("GET", `${base(r)}/pullrequests/${id}/diffstat?pagelen=500`)).values);
export const prChecks = async (r: Repo, id: number) => parseChecks((await json<{ values: Parameters<typeof parseChecks>[0] }>("GET", `${base(r)}/pullrequests/${id}/statuses?pagelen=50`)).values);
/** Unified diff of one file (or the whole PR). */
export const prDiff = (r: Repo, id: number, path?: string) => raw("GET", `${base(r)}/pullrequests/${id}/diff${path ? `?path=${enc(path)}` : ""}`);

export const approve = (r: Repo, id: number, on: boolean) => raw(on ? "POST" : "DELETE", `${base(r)}/pullrequests/${id}/approve`);
export const requestChanges = (r: Repo, id: number, on: boolean) => raw(on ? "POST" : "DELETE", `${base(r)}/pullrequests/${id}/request-changes`);
export const comment = (r: Repo, id: number, text: string, parent?: number) => raw("POST", `${base(r)}/pullrequests/${id}/comments`, { content: { raw: text }, ...(parent ? { parent: { id: parent } } : {}) });
export const merge = (r: Repo, id: number, strategy: "merge_commit" | "squash" | "fast_forward", closeSource: boolean, message?: string) =>
  raw("POST", `${base(r)}/pullrequests/${id}/merge`, { type: "pullrequest", merge_strategy: strategy, close_source_branch: closeSource, ...(message ? { message } : {}) });
export const decline = (r: Repo, id: number) => raw("POST", `${base(r)}/pullrequests/${id}/decline`);

/** The repo's main branch name. */
export const mainBranch = async (r: Repo) => (await json<{ mainbranch?: { name?: string } }>("GET", `${base(r)}?fields=mainbranch.name`)).mainbranch?.name ?? "master";

/** Default reviewers for the repo (minus you — Bitbucket refuses the author as reviewer). */
export async function defaultReviewers(r: Repo): Promise<BbUser[]> {
  const me = useBitbucket.getState().me?.uuid;
  const res = await json<{ values: { user?: Parameters<typeof parseUser>[0] }[] }>("GET", `${base(r)}/effective-default-reviewers?pagelen=100`);
  return res.values.map((v) => parseUser(v.user)).filter((u) => u.uuid && u.uuid !== me);
}

/** People who reviewed recent PRs in this repo (to pick extra reviewers). */
export async function recentReviewers(r: Repo): Promise<BbUser[]> {
  const prs = await listPrs(r, "merged").catch(() => [] as BbPr[]);
  const me = useBitbucket.getState().me?.uuid;
  const seen = new Map<string, BbUser>();
  for (const p of prs) for (const u of [...p.reviewers, p.author]) if (u.uuid && u.uuid !== me && !seen.has(u.uuid)) seen.set(u.uuid, { uuid: u.uuid, name: u.name, avatar: u.avatar });
  return [...seen.values()];
}

export async function createPr(r: Repo, pr: { title: string; description: string; source: string; destination: string; reviewers: string[]; closeSource: boolean; draft: boolean }): Promise<BbPr> {
  return parsePr(
    await json("POST", `${base(r)}/pullrequests`, {
      title: pr.title,
      description: pr.description,
      source: { branch: { name: pr.source } },
      destination: { branch: { name: pr.destination } },
      reviewers: pr.reviewers.map((uuid) => ({ uuid })),
      close_source_branch: pr.closeSource,
      draft: pr.draft,
    }),
  );
}

const members = new Map<string, Promise<BbUser[]>>();
/** Everyone in the workspace (up to 1000, cached for the session) — to search reviewers. */
export function workspaceMembers(workspace: string): Promise<BbUser[]> {
  if (!members.has(workspace)) {
    const load = async () => {
      const out: BbUser[] = [];
      for (let page = 1; page <= 10; page++) {
        const r = await json<{ values: { user?: Parameters<typeof parseUser>[0] }[]; next?: string }>("GET", `workspaces/${enc(workspace)}/members?pagelen=100&page=${page}`);
        out.push(...r.values.map((v) => parseUser(v.user)).filter((u) => u.uuid));
        if (!r.next) break;
      }
      const me = useBitbucket.getState().me?.uuid;
      return out.filter((u) => u.uuid !== me).sort((a, b) => a.name.localeCompare(b.name));
    };
    members.set(workspace, load().catch((e) => (members.delete(workspace), Promise.reject(e))));
  }
  return members.get(workspace)!;
}
