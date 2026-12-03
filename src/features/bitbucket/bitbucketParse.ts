/** Pure Bitbucket Cloud helpers (no I/O): remotes, pull requests, reviewers, comments, files. */

export interface BbUser {
  uuid: string;
  name: string;
  avatar: string;
}
export type ReviewState = "approved" | "changes" | "pending";
export interface BbReviewer extends BbUser {
  state: ReviewState;
  reviewer: boolean;
}
export type PrState = "OPEN" | "MERGED" | "DECLINED" | "SUPERSEDED";
export interface BbPr {
  id: number;
  title: string;
  description: string;
  state: PrState;
  author: BbUser;
  source: string;
  sourceHash: string;
  destination: string;
  reviewers: BbReviewer[];
  comments: number;
  tasks: number;
  created: number;
  updated: number;
  url: string;
  draft: boolean;
}
export interface BbComment {
  id: number;
  parent: number | null;
  author: BbUser;
  body: string;
  html: string;
  at: number;
  inline: { path: string; line: number | null } | null;
  replies: BbComment[];
}
export interface BbFile {
  path: string;
  old: string | null;
  status: "added" | "removed" | "modified" | "renamed";
  added: number;
  removed: number;
}
export type CheckState = "success" | "failed" | "running" | "stopped";
export interface BbCheck {
  name: string;
  state: CheckState;
  url: string;
}

/** "git@bitbucket.org:team/repo.git" / "https://user@bitbucket.org/team/repo.git" → { workspace, repo }. */
export function repoFromRemote(url: string): { workspace: string; repo: string } | null {
  const m = /bitbucket\.org[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? { workspace: m[1]!, repo: m[2]! } : null;
}

interface RawUser {
  uuid?: string;
  display_name?: string;
  nickname?: string;
  links?: { avatar?: { href?: string } };
}
export const parseUser = (u: RawUser | null | undefined): BbUser => ({ uuid: u?.uuid ?? "", name: u?.display_name ?? u?.nickname ?? "Someone", avatar: u?.links?.avatar?.href ?? "" });
const time = (s?: string) => (s ? Date.parse(s) || 0 : 0);

interface RawParticipant {
  user?: RawUser;
  role?: string;
  approved?: boolean;
  state?: string | null;
}
interface RawPr {
  id: number;
  title?: string;
  description?: string;
  state?: string;
  draft?: boolean;
  author?: RawUser;
  source?: { branch?: { name?: string }; commit?: { hash?: string } };
  destination?: { branch?: { name?: string } };
  participants?: RawParticipant[];
  reviewers?: RawUser[];
  comment_count?: number;
  task_count?: number;
  created_on?: string;
  updated_on?: string;
  links?: { html?: { href?: string } };
}

/** Reviewers (with their vote) first, then other participants who voted. */
export function parseReviewers(pr: Pick<RawPr, "participants" | "reviewers">): BbReviewer[] {
  const out = new Map<string, BbReviewer>();
  for (const r of pr.reviewers ?? []) out.set(r.uuid ?? "", { ...parseUser(r), state: "pending", reviewer: true });
  for (const p of pr.participants ?? []) {
    const u = parseUser(p.user);
    const state: ReviewState = p.state === "changes_requested" ? "changes" : p.approved || p.state === "approved" ? "approved" : "pending";
    const reviewer = p.role === "REVIEWER" || out.has(u.uuid);
    if (reviewer || state !== "pending") out.set(u.uuid, { ...u, state, reviewer });
  }
  return [...out.values()].sort((a, b) => Number(b.reviewer) - Number(a.reviewer));
}

export function parsePr(r: RawPr): BbPr {
  return {
    id: r.id,
    title: r.title ?? "",
    description: r.description ?? "",
    state: (r.state as PrState) ?? "OPEN",
    author: parseUser(r.author),
    source: r.source?.branch?.name ?? "",
    sourceHash: r.source?.commit?.hash ?? "",
    destination: r.destination?.branch?.name ?? "",
    reviewers: parseReviewers(r),
    comments: r.comment_count ?? 0,
    tasks: r.task_count ?? 0,
    created: time(r.created_on),
    updated: time(r.updated_on),
    url: r.links?.html?.href ?? "",
    draft: !!r.draft,
  };
}

interface RawComment {
  id: number;
  deleted?: boolean;
  parent?: { id?: number } | null;
  user?: RawUser;
  content?: { raw?: string; html?: string };
  created_on?: string;
  inline?: { path?: string; to?: number | null; from?: number | null } | null;
}
/** Flat comments → threads (oldest first inside a thread, newest thread first). Deleted ones dropped. */
export function commentThreads(raw: RawComment[]): BbComment[] {
  const all = new Map<number, BbComment>();
  for (const c of raw.filter((x) => !x.deleted)) {
    all.set(c.id, {
      id: c.id,
      parent: c.parent?.id ?? null,
      author: parseUser(c.user),
      body: c.content?.raw ?? "",
      html: c.content?.html ?? "",
      at: time(c.created_on),
      inline: c.inline?.path ? { path: c.inline.path, line: c.inline.to ?? c.inline.from ?? null } : null,
      replies: [],
    });
  }
  const roots: BbComment[] = [];
  for (const c of [...all.values()].sort((a, b) => a.at - b.at)) {
    const p = c.parent != null ? all.get(c.parent) : undefined;
    if (p) p.replies.push(c);
    else roots.push(c);
  }
  return roots.reverse();
}

export function parseDiffstat(values: { status?: string; lines_added?: number; lines_removed?: number; old?: { path?: string } | null; new?: { path?: string } | null }[]): BbFile[] {
  return values.map((v) => ({
    path: v.new?.path ?? v.old?.path ?? "",
    old: v.status === "renamed" ? (v.old?.path ?? null) : null,
    status: (["added", "removed", "renamed"].includes(v.status ?? "") ? v.status : "modified") as BbFile["status"],
    added: v.lines_added ?? 0,
    removed: v.lines_removed ?? 0,
  }));
}

export function parseChecks(values: { state?: string; name?: string; key?: string; url?: string }[]): BbCheck[] {
  const map: Record<string, CheckState> = { SUCCESSFUL: "success", FAILED: "failed", INPROGRESS: "running", STOPPED: "stopped" };
  return values.map((v) => ({ name: v.name || v.key || "Build", state: map[v.state ?? ""] ?? "running", url: v.url ?? "" }));
}

/** "feature/UAPM-185-derivacion-cita" → "UAPM-185 Derivacion cita". */
export function titleFromBranch(branch: string): string {
  const last = branch.split("/").pop() ?? branch;
  const m = /^([A-Za-z][A-Za-z0-9]+-\d+)[-_ ]?(.*)$/.exec(last);
  const words = (m ? m[2]! : last).replace(/[-_]+/g, " ").trim();
  const nice = words ? words[0]!.toUpperCase() + words.slice(1) : "";
  return [m?.[1]?.toUpperCase(), nice].filter(Boolean).join(" ");
}

/** Where a branch normally merges (git-flow): feature/bugfix → develop, hotfix/release → master/main. */
export function defaultDestination(source: string, branches: string[], main: string): string {
  const has = (b: string) => branches.includes(b);
  if (/^(feature|bugfix)\//.test(source) && has("develop")) return "develop";
  return main;
}

/** Summary of reviews: "2/3 approved", any changes requested. */
export const reviewSummary = (rs: BbReviewer[]) => ({ approved: rs.filter((r) => r.state === "approved").length, changes: rs.some((r) => r.state === "changes"), total: rs.filter((r) => r.reviewer).length });
