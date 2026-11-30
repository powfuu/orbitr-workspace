/** Pure Jira helpers (testable): branch → keys, Atlassian rich text → Markdown, issue model, JQL. */

export interface JiraComment {
  id: string;
  author: string;
  authorId: string;
  /** Account ids mentioned in the comment. */
  mentions: string[];
  /** Their names as written ("@Ana Pérez"), to highlight them. */
  mentionNames: string[];
  created: string;
  body: string;
}
export interface JiraAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}
export interface JiraSprint {
  id: number;
  name: string;
  state: "active" | "closed" | "future" | string;
  /** YYYY-MM-DD, "" when unknown. */
  start: string;
  end: string;
}

export interface JiraIssue {
  key: string;
  summary: string;
  url: string;
  type: string;
  status: string;
  statusCategory: string;
  priority: string;
  assignee: string;
  reporter: string;
  labels: string[];
  updated: string;
  description: string;
  comments: JiraComment[];
  attachments: JiraAttachment[];
  /** Sprints the issue has been in, latest first. */
  sprints: JiraSprint[];
  project: string;
  /** Numeric ids (reactions need them). */
  issueId: string;
  projectId: string;
  assigneeId: string;
  points: number | null;
  /** The story points field this issue uses ("" when the site has none). */
  pointsField: string;
}

const KEY_IN = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]+-\d+)(?!\d)/g;
const KEY_ONLY = /^[A-Za-z][A-Za-z0-9]+-\d+$/;

/** Issue keys found in branch names (feature/UAPM-185-x → UAPM-185), uppercase, first-seen order. */
export function issueKeysFromBranches(branches: string[]): string[] {
  const out = new Set<string>();
  for (const b of branches) for (const m of b.matchAll(KEY_IN)) out.add(m[1]!.toUpperCase());
  return [...out];
}

// ---- Atlassian Document Format → Markdown ----

interface Node {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: Node[];
}

function inline(nodes: Node[] = []): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text": {
          let t = n.text ?? "";
          for (const m of n.marks ?? []) {
            if (m.type === "code") t = `\`${t}\``;
            else if (m.type === "strong") t = `**${t}**`;
            else if (m.type === "em") t = `_${t}_`;
            else if (m.type === "strike") t = `~~${t}~~`;
            else if (m.type === "link") t = `[${t}](${String(m.attrs?.href ?? "")})`;
          }
          return t;
        }
        case "hardBreak":
          return "\n";
        case "mention":
        case "emoji":
          return String(n.attrs?.text ?? n.attrs?.shortName ?? "");
        case "inlineCard":
          return String(n.attrs?.url ?? "");
        case "status":
          return `[${String(n.attrs?.text ?? "")}]`;
        case "date":
          return new Date(Number(n.attrs?.timestamp ?? 0)).toISOString().slice(0, 10);
        default:
          return n.content ? inline(n.content) : n.text ?? "";
      }
    })
    .join("");
}

const media = (n: Node) => `[image: ${String(n.attrs?.alt ?? n.attrs?.filename ?? n.attrs?.id ?? "attachment")}]`;

function list(n: Node, ordered: boolean, depth: number): string {
  return (n.content ?? [])
    .map((item, i) => {
      const bullet = ordered ? `${i + 1}.` : "-";
      const pad = "  ".repeat(depth);
      const parts = (item.content ?? []).map((c) =>
        c.type === "bulletList" || c.type === "orderedList" ? list(c, c.type === "orderedList", depth + 1) : block(c, depth),
      );
      const [first = "", ...rest] = parts;
      return [`${pad}${bullet} ${first}`, ...rest].join("\n");
    })
    .join("\n");
}

function block(n: Node, depth = 0): string {
  switch (n.type) {
    case "paragraph":
      return inline(n.content);
    case "heading":
      return `${"#".repeat(Number(n.attrs?.level ?? 2))} ${inline(n.content)}`;
    case "bulletList":
      return list(n, false, depth);
    case "orderedList":
      return list(n, true, depth);
    case "codeBlock":
      return `\`\`\`${String(n.attrs?.language ?? "")}\n${inline(n.content)}\n\`\`\``;
    case "blockquote":
    case "panel":
      return blocks(n.content).split("\n").map((l) => `> ${l}`).join("\n");
    case "rule":
      return "---";
    case "media":
      return media(n);
    case "mediaSingle":
    case "mediaGroup":
      return (n.content ?? []).map(media).join("\n");
    case "table": {
      const rows = (n.content ?? []).map((r) => `| ${(r.content ?? []).map((c) => blocks(c.content).replace(/\n+/g, " ")).join(" | ")} |`);
      const cols = n.content?.[0]?.content?.length ?? 0;
      return [rows[0], `|${" --- |".repeat(cols)}`, ...rows.slice(1)].join("\n");
    }
    default:
      return n.content ? blocks(n.content) : n.text ?? "";
  }
}

const blocks = (nodes: Node[] = []) => nodes.map((n) => block(n)).filter((s) => s !== "").join("\n\n");

/** Jira's rich text (ADF) as Markdown; plain strings pass through. */
export function adfToMarkdown(doc: unknown): string {
  if (!doc) return "";
  if (typeof doc === "string") return doc;
  return blocks((doc as Node).content);
}

/** Account ids of every @mention in a rich-text document. */
function mentionsIn(doc: unknown, attr: "id" | "text" = "id"): string[] {
  const out: string[] = [];
  const walk = (n?: Node) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "mention" && n.attrs?.[attr]) out.push(String(n.attrs[attr]));
    n.content?.forEach(walk);
  };
  walk(doc as Node);
  return out;
}

// ---- Issues ----

type Raw = { key: string; id?: string; fields: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

export function parseIssue(raw: Raw, site: string, sprintField?: string, pointsFields: string[] = []): JiraIssue {
  const f = raw.fields ?? {};
  const pf = pointsFields.find((id) => typeof f[id] === "number") ?? pointsFields[0] ?? "";
  return {
    key: raw.key,
    summary: f.summary ?? "",
    url: `https://${site}/browse/${raw.key}`,
    type: f.issuetype?.name ?? "",
    status: f.status?.name ?? "",
    statusCategory: f.status?.statusCategory?.key ?? "",
    priority: f.priority?.name ?? "",
    assignee: f.assignee?.displayName ?? "Unassigned",
    reporter: f.reporter?.displayName ?? "",
    labels: f.labels ?? [],
    updated: f.updated ?? "",
    description: adfToMarkdown(f.description),
    comments: (f.comment?.comments ?? []).map((c: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      id: String(c.id),
      author: c.author?.displayName ?? "",
      authorId: c.author?.accountId ?? "",
      mentions: mentionsIn(c.body),
      mentionNames: mentionsIn(c.body, "text"),
      created: c.created ?? "",
      body: adfToMarkdown(c.body),
    })),
    sprints: ((sprintField && f[sprintField]) || [])
      .map((x: Record<string, any>) => ({ id: Number(x.id), name: String(x.name ?? ""), state: String(x.state ?? ""), start: String(x.startDate ?? "").slice(0, 10), end: String(x.endDate ?? "").slice(0, 10) })) // eslint-disable-line @typescript-eslint/no-explicit-any
      .sort((a: JiraSprint, b: JiraSprint) => b.start.localeCompare(a.start) || b.id - a.id),
    project: raw.key.split("-")[0] ?? "",
    issueId: String(raw.id ?? ""),
    projectId: String(f.project?.id ?? ""),
    assigneeId: f.assignee?.accountId ?? "",
    points: pf && typeof f[pf] === "number" ? f[pf] : null,
    pointsField: pf,
    attachments: (f.attachment ?? []).map((a: Record<string, any>) => ({ id: String(a.id), filename: a.filename, mimeType: a.mimeType ?? "", size: a.size ?? 0 })), // eslint-disable-line @typescript-eslint/no-explicit-any
  };
}

const when = (iso: string) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : "");
const kb = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Inline image placeholders produced by adfToMarkdown: "[image: name]". */
export const IMAGE_REF = /\[image: ([^\]]+)\]/g;

/**
 * The whole issue as Markdown, ready to paste into an agent. `files` maps attachment names to
 * local paths: images then point at files the agent can open.
 */
export function issueToMarkdown(i: JiraIssue, files: Record<string, string> = {}): string {
  const link = (text: string) => text.replace(IMAGE_REF, (m, name: string) => (files[name] ? `![${name}](${files[name]})` : m));
  const meta = [
    `- Type: ${i.type}`,
    `- Status: ${i.status}`,
    i.priority && `- Priority: ${i.priority}`,
    `- Assignee: ${i.assignee}`,
    i.reporter && `- Reporter: ${i.reporter}`,
    i.labels.length > 0 && `- Labels: ${i.labels.join(", ")}`,
  ].filter(Boolean);
  const out = [`# ${i.key}: ${i.summary}`, i.url, meta.join("\n"), "## Description", link(i.description) || "_No description._"];
  if (i.comments.length) out.push("## Comments", i.comments.map((c) => `### ${c.author} · ${when(c.created)}\n\n${link(c.body)}`).join("\n\n"));
  if (i.attachments.length)
    out.push("## Attachments", i.attachments.map((a) => (files[a.filename] ? `- ${a.filename}: ${files[a.filename]}` : `- ${a.filename} (${a.mimeType || "file"}, ${kb(a.size)})`)).join("\n"));
  return out.join("\n\n") + "\n";
}

// ---- JQL ----

export type JiraView = "mine" | "branches" | "search";

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** JQL for a filter; null when there's nothing to ask for. User text is always quoted. */
/** "current" (open sprints), "past", "future", one sprint by id, or "all". */
export type SprintFilter = "current" | "past" | "future" | "all" | number;

export function buildJql({ view, keys = [], text = "", status, sprint = "all" }: { view: JiraView; keys?: string[]; text?: string; status?: string; sprint?: SprintFilter }): string | null {
  const and: string[] = [];
  // Every status (QA, Ready to deploy, Done…): the sprint filter decides how far back to look.
  if (view === "mine") and.push("assignee = currentUser()");
  if (view === "branches") {
    const valid = keys.filter((k) => KEY_ONLY.test(k));
    if (!valid.length) return null;
    and.push(`key in (${valid.join(", ")})`);
  }
  if (view === "search") {
    const t = text.trim();
    if (!t) return null;
    if (KEY_ONLY.test(t)) return `key = ${t.toUpperCase()}`;
    and.push(`text ~ ${quote(t)}`);
  }
  if (sprint === "current") and.push("sprint in openSprints()");
  else if (sprint === "past") and.push("sprint in closedSprints()");
  else if (sprint === "future") and.push("sprint in futureSprints()");
  else if (typeof sprint === "number") and.push(`sprint = ${Math.trunc(sprint)}`);
  if (status) and.push(`status = ${quote(status)}`);
  return `${and.join(" AND ")} ORDER BY updated DESC`;
}

// ---- Notifications ----

export interface JiraNotification {
  /** "<KEY>#<commentId>", stable for read/unread. */
  id: string;
  kind: "mention" | "comment";
  issueKey: string;
  summary: string;
  url: string;
  commentId: string;
  author: string;
  created: string;
  excerpt: string;
}

/**
 * Comments from other people since `since` on the given issues: "mention" when they @mention
 * you, otherwise "comment" (activity on issues you're involved in). Newest first.
 */
export function notificationsFrom(issues: JiraIssue[], meId: string, since: number): JiraNotification[] {
  const out: JiraNotification[] = [];
  for (const i of issues) {
    for (const c of i.comments) {
      if (c.authorId === meId || Date.parse(c.created) < since) continue;
      out.push({
        id: `${i.key}#${c.id}`,
        kind: c.mentions.includes(meId) ? "mention" : "comment",
        issueKey: i.key,
        summary: i.summary,
        url: `${i.url}?focusedCommentId=${c.id}`,
        commentId: c.id,
        author: c.author,
        created: c.created,
        excerpt: c.body.replace(/\s+/g, " ").trim().slice(0, 180),
      });
    }
  }
  return out.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
}

// ---- Rich paste ----

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inlineHtml(s: string) {
  return esc(s)
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => `<p><strong>[${alt}]</strong></p><img alt="${alt}" src="${src.startsWith("/") ? `file://${src}` : src}" style="max-width:100%">`)
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, "$1<em>$2</em>")
    .replace(/(^|\s)(https?:\/\/\S+)/g, '$1<a href="$2">$2</a>');
}

/** The agent Markdown as simple HTML (headings, lists, code, images) so rich apps paste it with images. */
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith("```")) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i]!);
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
    } else if (/^#{1,6} /.test(l)) {
      const n = l.indexOf(" ");
      out.push(`<h${n}>${inlineHtml(l.slice(n + 1))}</h${n}>`);
    } else if (/^(- |\d+\. )/.test(l)) {
      const ordered = /^\d/.test(l);
      const items: string[] = [];
      for (; i < lines.length && /^(- |\d+\. )/.test(lines[i]!); i++) items.push(`<li>${inlineHtml(lines[i]!.replace(/^(- |\d+\. )/, ""))}</li>`);
      i--;
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
    } else if (l.trim()) out.push(`<p>${inlineHtml(l)}</p>`);
  }
  return out.join("\n");
}

// ---- Edits ----

/** A typed comment as Jira rich text: blank lines split paragraphs, "@Name" of a known person becomes a mention. */
export function commentToAdf(text: string, people: Record<string, string>) {
  const names = Object.keys(people).sort((a, b) => b.length - a.length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const at = names.length ? new RegExp(`@(${names.map(esc).join("|")})`, "g") : null;
  const paragraph = (p: string) => {
    const content: Record<string, unknown>[] = [];
    let last = 0;
    for (const m of at ? p.matchAll(at) : []) {
      if (m.index! > last) content.push({ type: "text", text: p.slice(last, m.index) });
      content.push({ type: "mention", attrs: { id: people[m[1]!], text: `@${m[1]}` } });
      last = m.index! + m[0].length;
    }
    if (last < p.length) content.push({ type: "text", text: p.slice(last) });
    return { type: "paragraph", content };
  };
  return { type: "doc", version: 1, content: text.trim().split(/\n\s*\n/).map((p) => paragraph(p.trim())) };
}

/** Which custom fields hold the sprint and the story points on this site. */
export function jiraFields(fields: { id: string; name: string; schema?: { type?: string; custom?: string } }[]) {
  return {
    sprint: fields.find((f) => f.schema?.custom === "com.pyxis.greenhopper.jira:gh-sprint")?.id ?? "",
    points: fields.filter((f) => /^story points?( estimate)?$|^story point estimate$/i.test(f.name) && f.schema?.type === "number").map((f) => f.id),
  };
}
