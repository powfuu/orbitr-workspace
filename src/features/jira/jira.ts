import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { useWorkspaces } from "../../stores/workspaceStore";
import { branchService } from "../../services/git";
import { isTauri } from "../../lib/platform";
import { buildJql, commentToAdf, jiraFields, issueKeysFromBranches, issueToMarkdown, markdownToHtml, notificationsFrom, parseIssue, type JiraAttachment, type JiraIssue, type JiraNotification, type JiraView, type SprintFilter } from "./jiraParse";

/** Read-only Jira Cloud: connection (token in the Keychain), searches, issues and an inbox. */

const LIST_FIELDS = "summary,status,issuetype,priority,assignee,updated";
const ISSUE_FIELDS = "summary,status,issuetype,priority,assignee,reporter,labels,updated,description,comment,attachment,project";
const INBOX_DAYS = 30;
const POLL_MS = 3 * 60_000;

interface Persisted {
  site: string;
  email: string;
  me: { accountId: string; name: string } | null;
}
interface JiraState extends Persisted {
  notifications: JiraNotification[];
  inboxError: string | null;
  inboxAt: number;
  branchKeys: string[];
  /** Issue to show when the Jira tab opens (from the sidebar / inbox). */
  focusKey: string | null;
}

export const useJira = create<JiraState>()(
  persist(
    (): JiraState => ({ site: "", email: "", me: null, notifications: [], inboxError: null, inboxAt: 0, branchKeys: [], focusKey: null }),
    { ...persistOptions, name: "orbitr.jira", partialize: (s): Persisted => ({ site: s.site, email: s.email, me: s.me }) },
  ),
);

const creds = () => {
  const { site, email } = useJira.getState();
  return { site, email };
};
const get = async <T,>(path: string) => JSON.parse(await invoke<string>("jira_get", { ...creds(), path })) as T;

/** Normalises what people paste: "https://acme.atlassian.net/jira/…" → "acme.atlassian.net". */
export const cleanSite = (s: string) => {
  const host = s.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0] ?? "";
  // "acme" → "acme.atlassian.net"; a mistyped ending ("acme.atlassian.ne") is completed too.
  if (!host) return "";
  const name = host.split(".")[0]!;
  return host.endsWith(".atlassian.net") ? host : `${name}.atlassian.net`;
};

export async function connect(site: string, email: string, token: string) {
  site = cleanSite(site);
  email = email.trim();
  await invoke<string>("jira_connect", { site, email, token: token.trim() });
  await finishConnect(site, email);
}

async function finishConnect(site: string, email: string) {
  useJira.setState({ site, email, notifications: [] });
  const me = await get<{ accountId: string; displayName: string }>("myself");
  useJira.setState({ me: { accountId: me.accountId, name: me.displayName } });
  void refreshInbox();
}

export async function disconnect() {
  await invoke("jira_disconnect", creds()).catch(() => undefined);
  useJira.setState({ me: null, notifications: [], inboxError: null });
}

/** Whether a token for the saved site/email is still in the Keychain. */
export const stillConnected = () => (useJira.getState().me ? invoke<boolean>("jira_connected", creds()) : Promise.resolve(false));

let fieldInfo: Promise<{ sprint: string; points: string[] }> | null = null;
/** The site's Sprint and Story points custom fields (empty when it has no Jira Software). */
function fields() {
  fieldInfo ??= get<Parameters<typeof jiraFields>[0]>("field").then(jiraFields, () => ((fieldInfo = null), { sprint: "", points: [] }));
  return fieldInfo;
}
const extra = (f: { sprint: string; points: string[] }) => [f.sprint, ...f.points].filter(Boolean).map((x) => `,${x}`).join("");

export async function search(view: JiraView, opts: { text?: string; status?: string; sprint?: SprintFilter } = {}): Promise<JiraIssue[] | null> {
  const keys = view === "branches" ? await loadBranchKeys() : [];
  const f = await fields();
  // Without Jira Software there are no sprints: ignore the sprint filter rather than fail.
  const jql = buildJql({ view, keys, ...opts, sprint: f.sprint ? opts.sprint : "all" });
  if (!jql) return null;
  const res = await get<{ issues: { key: string; fields: Record<string, unknown> }[] }>(`search/jql?jql=${encodeURIComponent(jql)}&fields=${LIST_FIELDS}${extra(f)}&maxResults=100`);
  return res.issues.map((r) => parseIssue(r, useJira.getState().site, f.sprint, f.points));
}

export async function loadIssue(key: string): Promise<JiraIssue> {
  const f = await fields();
  return parseIssue(await get(`issue/${encodeURIComponent(key)}?fields=${ISSUE_FIELDS}${extra(f)}`), useJira.getState().site, f.sprint, f.points);
}

const images = new Map<string, Promise<string>>();
/** An attachment as a data: URL (cached for the session). */
export function attachmentUrl(id: string) {
  if (!images.has(id)) images.set(id, invoke<string>("jira_attachment", { ...creds(), id }).catch((e) => (images.delete(id), Promise.reject(e))));
  return images.get(id)!;
}

/** Issue keys found in the local branches of every project (UAPM-185 from feature/UAPM-185-x). */
export async function loadBranchKeys() {
  const repos = Object.values(useWorkspaces.getState().projects).map((p) => p.path);
  const names = (await Promise.all(repos.map((r) => branchService.list(r).then((bs) => bs.map((b) => b.name), () => [])))).flat();
  const keys = issueKeysFromBranches(names);
  useJira.setState({ branchKeys: keys });
  return keys;
}

/** Recent comments by others on issues you're assigned, reported or watching (last 30 days). */
export async function refreshInbox() {
  const { me } = useJira.getState();
  if (!me || !isTauri) return;
  try {
    const jql = `(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) AND updated >= -${INBOX_DAYS}d ORDER BY updated DESC`;
    const res = await get<{ issues: { key: string; fields: Record<string, unknown> }[] }>(`search/jql?jql=${encodeURIComponent(jql)}&fields=summary,comment&maxResults=50`);
    const issues = res.issues.map((r) => parseIssue(r, useJira.getState().site));
    useJira.setState({ notifications: notificationsFrom(issues, me.accountId, Date.now() - INBOX_DAYS * 86_400_000), inboxError: null, inboxAt: Date.now() });
  } catch (e) {
    useJira.setState({ inboxError: String(e) });
  }
}

/** Polls the inbox every few minutes and when the window regains focus. Call once at startup. */
export function startJiraPolling() {
  if (!isTauri) return;
  void refreshInbox();
  window.setInterval(() => void refreshInbox(), POLL_MS);
  window.addEventListener("focus", () => {
    if (Date.now() - useJira.getState().inboxAt > 60_000) void refreshInbox();
  });
}

/** Opens the Jira tab, optionally on one issue. */
export function openJira(key?: string) {
  if (key) useJira.setState({ focusKey: key });
  void import("../../stores/tabStore").then(({ useTabs }) => useTabs.getState().open({ type: "jira" }));
}

/** Downloads an attachment to the app cache; returns the local path (an agent can open it). */
export const attachmentFile = (key: string, a: JiraAttachment) => invoke<string>("jira_attachment_file", { ...creds(), id: a.id, key, filename: a.filename });

/** Puts an image attachment on the clipboard as a real image (⌘V pastes it). */
export async function copyImage(key: string, a: JiraAttachment) {
  await invoke("jira_copy_image", { path: await attachmentFile(key, a) });
}

/** Copies the issue as Markdown with every attachment saved locally and linked by path. */
export async function copyForAgent(issue: JiraIssue) {
  const files: Record<string, string> = {};
  await Promise.allSettled(issue.attachments.map(async (a) => (files[a.filename] = await attachmentFile(issue.key, a))));
  const md = issueToMarkdown(issue, files);
  // Text for agents/terminals + HTML with the images for rich apps (Notes, Slack, Word…).
  await invoke("jira_copy_rich", { markdown: md, html: markdownToHtml(md) });
  return Object.keys(files).length;
}

// ---- Edits (each one an explicit action on the issue page) ----

const send = async <T,>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => {
  const text = await invoke<string>("jira_send", { ...creds(), method, path, body: body === undefined ? null : JSON.stringify(body) });
  return (text ? JSON.parse(text) : null) as T;
};

export interface Transition {
  id: string;
  name: string;
  to: string;
  category: string;
}
export async function transitions(key: string): Promise<Transition[]> {
  const r = await send<{ transitions: { id: string; name: string; to: { name: string; statusCategory?: { key?: string } } }[] }>("GET", `issue/${key}/transitions`);
  return r.transitions.map((t) => ({ id: t.id, name: t.name, to: t.to.name, category: t.to.statusCategory?.key ?? "" }));
}
export const transition = (key: string, id: string) => send("POST", `issue/${key}/transitions`, { transition: { id } });

/** Active and upcoming sprints of the project's first scrum board. */
export async function openSprintsOf(project: string): Promise<{ id: number; name: string; state: string; start: string; end: string }[]> {
  const boards = await send<{ values: { id: number; type: string }[] }>("GET", `agile/board?projectKeyOrId=${encodeURIComponent(project)}`);
  for (const b of boards.values.filter((x) => x.type === "scrum")) {
    try {
      const r = await send<{ values: { id: number; name: string; state: string; startDate?: string; endDate?: string }[] }>("GET", `agile/board/${b.id}/sprint?state=active,future`);
      return r.values.map((x) => ({ id: x.id, name: x.name, state: x.state, start: (x.startDate ?? "").slice(0, 10), end: (x.endDate ?? "").slice(0, 10) }));
    } catch {
      /* next board */
    }
  }
  return [];
}
export const moveToSprint = (sprintId: number, key: string) => send("POST", `agile/sprint/${sprintId}/issue`, { issues: [key] });

export const setFields = (key: string, f: Record<string, unknown>) => send("PUT", `issue/${key}`, { fields: f });

export interface JiraUser {
  accountId: string;
  name: string;
}
export async function assignable(key: string, query: string): Promise<JiraUser[]> {
  const r = await send<{ accountId: string; displayName: string }[]>("GET", `user/assignable/search?issueKey=${key}&query=${encodeURIComponent(query)}&maxResults=20`);
  return r.map((u) => ({ accountId: u.accountId, name: u.displayName }));
}
export const assign = (key: string, accountId: string | null) => send("PUT", `issue/${key}/assignee`, { accountId });

/** Anyone on the site whose name matches (for @mentions). */
export async function people(query: string): Promise<JiraUser[]> {
  const r = await send<{ accountId: string; displayName: string; accountType?: string }[]>("GET", `user/search?query=${encodeURIComponent(query)}&maxResults=20`);
  return r.filter((u) => u.accountType !== "app").map((u) => ({ accountId: u.accountId, name: u.displayName }));
}

/** Posts a comment; "@Name" of people picked in the composer become real mentions. */
export const addComment = (key: string, text: string, people: Record<string, string>) => send("POST", `issue/${key}/comment`, { body: commentToAdf(text, people) });

// ---- Comment reactions ----
// Jira's public API has none; this is the reactions service Jira's own web uses
// (POST reactions/view, POST reactions, DELETE reactions — from @atlaskit/reactions). How Jira names
// a comment there (its "ARI") isn't documented, so the candidates below are tried and the one that
// returns the reactions already visible in Jira is remembered.

export interface Reaction {
  emojiId: string;
  count: number;
  reacted: boolean;
}

let cloud: Promise<string> | null = null;
const cloudId = () => (cloud ??= send<{ cloudId: string }>("GET", "tenant_info").then((r) => r.cloudId, (e) => ((cloud = null), Promise.reject(e))));

type Shape = { ari: (c: string, i: JiraIssue, comment: string) => string; container: (c: string, i: JiraIssue) => string };
const SHAPES: Shape[] = [
  { ari: (c, _i, m) => `ari:cloud:jira:${c}:comment/${m}`, container: (c, i) => `ari:cloud:jira:${c}:issue/${i.issueId}` },
  { ari: (c, i, m) => `ari:cloud:jira:${c}:comment/${i.issueId}/${m}`, container: (c, i) => `ari:cloud:jira:${c}:issue/${i.issueId}` },
  { ari: (c, _i, m) => `ari:cloud:jira:${c}:comment/${m}`, container: (c, i) => `ari:cloud:jira:${c}:project/${i.projectId}` },
  { ari: (c, i, m) => `ari:cloud:jira:${c}:comment/${i.issueId}/${m}`, container: (c, i) => `ari:cloud:jira:${c}:project/${i.projectId}` },
];
const SHAPE_KEY = "orbitr.jira.reactionShape";
let shape: number | null = (() => {
  try {
    const v = localStorage.getItem(SHAPE_KEY);
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
})();
const remember = (n: number) => {
  shape = n;
  try {
    localStorage.setItem(SHAPE_KEY, String(n));
  } catch {
    /* per-session only */
  }
};

type Raw = { emojiId: string; count: number; reacted: boolean; ari?: string };
const toReactions = (list: Raw[] = []) => list.filter((r) => r.count > 0).map((r) => ({ emojiId: r.emojiId, count: r.count, reacted: !!r.reacted }));

/** Reactions per comment id for an issue ({} when there are none or the service isn't reachable). */
export async function loadReactions(issue: JiraIssue): Promise<Record<string, Reaction[]>> {
  if (!issue.comments.length || !issue.issueId) return {};
  const c = await cloudId();
  const tryShape = async (n: number) => {
    const s = SHAPES[n]!;
    const aris = issue.comments.map((m) => s.ari(c, issue, m.id));
    const res = await send<Record<string, Raw[]>>("POST", "reactions/view", { containerAri: s.container(c, issue), aris });
    return Object.fromEntries(issue.comments.map((m, i) => [m.id, toReactions(res?.[aris[i]!])]));
  };
  if (shape !== null) return tryShape(shape);
  for (let n = 0; n < SHAPES.length; n++) {
    try {
      const r = await tryShape(n);
      if (Object.values(r).some((x) => x.length)) {
        remember(n);
        return r;
      }
    } catch (e) {
      if (needsWebSignIn(e)) throw e;
    }
  }
  return {};
}

/** Adds or removes your reaction; returns the comment's reactions afterwards. */
export async function toggleReaction(issue: JiraIssue, commentId: string, emojiId: string, on: boolean): Promise<Reaction[]> {
  // First time (or right after signing in): work out the comment id format from existing reactions.
  if (shape === null) await loadReactions(issue);
  const c = await cloudId();
  const s = SHAPES[shape ?? 0]!;
  const ari = s.ari(c, issue, commentId);
  const containerAri = s.container(c, issue);
  const res = on
    ? await send<{ reactions: Raw[] }>("POST", "reactions", { emojiId, ari, containerAri })
    : await send<{ reactions: Raw[] }>("DELETE", `reactions?ari=${encodeURIComponent(ari)}&emojiId=${emojiId}&containerAri=${encodeURIComponent(containerAri)}`);
  if (shape === null) remember(0);
  return toReactions(res?.reactions);
}

/** Opens Jira's own sign-in in an Orbitr window; resolves once the web session is saved (for likes). */
export const webSignIn = () => invoke("jira_web_login", creds());
export const needsWebSignIn = (e: unknown) => /needs web sign-in/.test(String(e));
