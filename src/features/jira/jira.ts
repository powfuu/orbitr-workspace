import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { useWorkspaces } from "../../stores/workspaceStore";
import { branchService } from "../../services/git";
import { isTauri } from "../../lib/platform";
import { buildJql, issueKeysFromBranches, issueToMarkdown, markdownToHtml, notificationsFrom, parseIssue, type JiraAttachment, type JiraIssue, type JiraNotification, type JiraView, type SprintFilter } from "./jiraParse";

/** Read-only Jira Cloud: connection (token in the Keychain), searches, issues and an inbox. */

const LIST_FIELDS = "summary,status,issuetype,priority,assignee,updated";
const ISSUE_FIELDS = "summary,status,issuetype,priority,assignee,reporter,labels,updated,description,comment,attachment";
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

let sprintFieldId: Promise<string> | null = null;
/** The site's Sprint custom field id (customfield_10020 on most sites), "" when there's no Jira Software. */
function sprintField() {
  sprintFieldId ??= get<{ id: string; schema?: { custom?: string } }[]>("field")
    .then((fs) => fs.find((f) => f.schema?.custom === "com.pyxis.greenhopper.jira:gh-sprint")?.id ?? "")
    .catch(() => ((sprintFieldId = null), ""));
  return sprintFieldId;
}

export async function search(view: JiraView, opts: { text?: string; status?: string; sprint?: SprintFilter } = {}): Promise<JiraIssue[] | null> {
  const keys = view === "branches" ? await loadBranchKeys() : [];
  const sf = await sprintField();
  // Without Jira Software there are no sprints: ignore the sprint filter rather than fail.
  const jql = buildJql({ view, keys, ...opts, sprint: sf ? opts.sprint : "all" });
  if (!jql) return null;
  const res = await get<{ issues: { key: string; fields: Record<string, unknown> }[] }>(`search/jql?jql=${encodeURIComponent(jql)}&fields=${LIST_FIELDS}${sf ? `,${sf}` : ""}&maxResults=100`);
  return res.issues.map((r) => parseIssue(r, useJira.getState().site, sf));
}

export async function loadIssue(key: string): Promise<JiraIssue> {
  const sf = await sprintField();
  return parseIssue(await get(`issue/${encodeURIComponent(key)}?fields=${ISSUE_FIELDS}${sf ? `,${sf}` : ""}`), useJira.getState().site, sf);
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
