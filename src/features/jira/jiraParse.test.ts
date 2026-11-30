import assert from "node:assert";
import { test } from "node:test";
import { adfToMarkdown, buildJql, commentToAdf, jiraFields, issueKeysFromBranches, issueToMarkdown, markdownToHtml, notificationsFrom, parseIssue } from "./jiraParse.ts";

// jira-integration-AC-1
test("extracts issue keys from branch names", () => {
  const keys = issueKeysFromBranches(["feature/UAAPT-9889-ic-ojo", "UAPM-185-derivacion", "hotfix/6.5.3", "release/QA-USER", "feature/uaapt-9889-again", "bugfix/PAPAPTTD-977_filtros", "develop"]);
  assert.deepEqual(keys, ["UAAPT-9889", "UAPM-185", "PAPAPTTD-977"]);
});

// jira-integration-AC-2
test("converts Jira rich text (ADF) to Markdown", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Context" }] },
      { type: "paragraph", content: [
        { type: "text", text: "Hi " },
        { type: "mention", attrs: { text: "@Ana" } },
        { type: "text", text: " see " },
        { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://x.dev" } }] },
        { type: "text", text: ", it is ", marks: [] },
        { type: "text", text: "urgent", marks: [{ type: "strong" }] },
        { type: "text", text: " and " },
        { type: "text", text: "fn()", marks: [{ type: "code" }] },
      ] },
      { type: "bulletList", content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "two", marks: [{ type: "em" }] }] }] },
      ] },
      { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "first" }] }] }] },
      { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "const a = 1;" }] },
      { type: "mediaSingle", content: [{ type: "media", attrs: { alt: "screen.png" } }] },
      { type: "table", content: [
        { type: "tableRow", content: [{ type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] }, { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] }] },
        { type: "tableRow", content: [{ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "1" }] }] }, { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "2" }] }] }] },
      ] },
    ],
  };
  assert.equal(
    adfToMarkdown(doc),
    [
      "## Context",
      "",
      "Hi @Ana see [docs](https://x.dev), it is **urgent** and `fn()`",
      "",
      "- one",
      "- _two_",
      "",
      "1. first",
      "",
      "```ts\nconst a = 1;\n```",
      "",
      "[image: screen.png]",
      "",
      "| A | B |\n| --- | --- |\n| 1 | 2 |",
    ].join("\n"),
  );
  assert.equal(adfToMarkdown(null), "");
});

const RAW = {
  key: "UAPM-185",
  fields: {
    summary: "Derivación a especialista",
    status: { name: "In Progress" },
    issuetype: { name: "Story" },
    priority: { name: "High" },
    assignee: { displayName: "Everit" },
    reporter: { displayName: "PO" },
    labels: ["mobile"],
    updated: "2026-11-27T10:00:00.000+0100",
    description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Must route to a specialist." }] }] },
    comment: { comments: [{ id: "1", author: { displayName: "QA" }, created: "2026-11-28T09:30:00.000+0100", body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Fails on iOS." }] }] } }] },
    attachment: [{ id: "10", filename: "bug.png", mimeType: "image/png", size: 2048 }],
  },
};

// jira-integration-AC-3
test("builds agent-ready Markdown for an issue", () => {
  const issue = parseIssue(RAW, "acme.atlassian.net");
  assert.equal(issue.url, "https://acme.atlassian.net/browse/UAPM-185");
  const md = issueToMarkdown(issue);
  for (const part of [
    "# UAPM-185: Derivación a especialista",
    "https://acme.atlassian.net/browse/UAPM-185",
    "Story",
    "In Progress",
    "High",
    "Everit",
    "## Description",
    "Must route to a specialist.",
    "## Comments",
    "QA",
    "2026-11-28",
    "Fails on iOS.",
    "## Attachments",
    "bug.png",
  ]) assert.ok(md.includes(part), `missing: ${part}`);
});

// jira-integration-AC-5
test("builds JQL per filter and escapes user text", () => {
  assert.equal(buildJql({ view: "mine" }), "assignee = currentUser() ORDER BY updated DESC");
  assert.equal(buildJql({ view: "branches", keys: ["UAPM-185", "UAAPT-1"] }), "key in (UAPM-185, UAAPT-1) ORDER BY updated DESC");
  assert.equal(buildJql({ view: "branches", keys: [] }), null);
  assert.equal(buildJql({ view: "mine", status: "In Progress" }), 'assignee = currentUser() AND status = "In Progress" ORDER BY updated DESC');
  assert.equal(buildJql({ view: "search", text: "UAPM-185" }), "key = UAPM-185");
  assert.equal(buildJql({ view: "search", text: 'say "hi" \\ there' }), 'text ~ "say \\"hi\\" \\\\ there" ORDER BY updated DESC');
  assert.equal(buildJql({ view: "search", text: "  " }), null);
});

// jira-integration-AC-6
test("finds mentions of me and new comments from others, newest first", () => {
  const raw = (key: string, comments: unknown[]) => ({ key, fields: { summary: `S ${key}`, comment: { comments } } });
  const body = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
  const issues = [
    parseIssue(raw("A-1", [
      { id: "1", author: { accountId: "other", displayName: "Ana" }, created: "2026-11-28T10:00:00.000+0000", body: body({ type: "mention", attrs: { id: "me", text: "@Everit" } }, { type: "text", text: " can you check?" }) },
      { id: "2", author: { accountId: "me", displayName: "Everit" }, created: "2026-11-29T10:00:00.000+0000", body: body({ type: "text", text: "mine" }) },
      { id: "3", author: { accountId: "other", displayName: "Ana" }, created: "2026-10-01T10:00:00.000+0000", body: body({ type: "text", text: "too old" }) },
    ]), "x.atlassian.net"),
    parseIssue(raw("B-2", [
      { id: "4", author: { accountId: "qa", displayName: "QA" }, created: "2026-11-29T12:00:00.000+0000", body: body({ type: "text", text: "Fails on iOS" }) },
    ]), "x.atlassian.net"),
  ];
  const n = notificationsFrom(issues, "me", Date.parse("2026-11-01T00:00:00Z"));
  assert.deepEqual(n.map((x) => [x.issueKey, x.commentId, x.kind]), [["B-2", "4", "comment"], ["A-1", "1", "mention"]]);
  assert.equal(n[1]!.excerpt, "@Everit can you check?");
  assert.equal(n[1]!.id, "A-1#1");
});

// jira-integration-AC-3
test("agent Markdown points images at local files the agent can open", () => {
  const issue = parseIssue({ ...RAW, fields: { ...RAW.fields, description: { type: "doc", content: [{ type: "mediaSingle", content: [{ type: "media", attrs: { alt: "bug.png" } }] }] } } }, "acme.atlassian.net");
  const md = issueToMarkdown(issue, { "bug.png": "/cache/jira/UAPM-185/10-bug.png" });
  assert.ok(md.includes("![bug.png](/cache/jira/UAPM-185/10-bug.png)"));
  assert.ok(md.includes("- bug.png: /cache/jira/UAPM-185/10-bug.png"));
});

// jira-integration-AC-3
test("agent Markdown also renders as HTML with images for rich paste", () => {
  const html = markdownToHtml("# A-1: T & <x>\nhttps://a.dev\n\n- one\n- two\n\n```ts\nconst a = 1 < 2;\n```\n\n![shot.png](/c/jira/A-1/1-shot.png)\n\n**bold** `code`");
  assert.ok(html.includes("<h1>A-1: T &amp; &lt;x&gt;</h1>"));
  assert.ok(html.includes("<ul><li>one</li><li>two</li></ul>"));
  assert.ok(html.includes("<pre><code>const a = 1 &lt; 2;</code></pre>"));
  assert.ok(html.includes('<p><strong>[shot.png]</strong></p><img alt="shot.png" src="file:///c/jira/A-1/1-shot.png"'));
  assert.ok(html.includes("<strong>bold</strong> <code>code</code>"));
});

// jira-integration-AC-7
test("filters by sprint: current, past, upcoming, one sprint, all", () => {
  assert.equal(buildJql({ view: "mine", sprint: "current" }), "assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC");
  assert.equal(buildJql({ view: "mine", sprint: "past" }), "assignee = currentUser() AND sprint in closedSprints() ORDER BY updated DESC");
  assert.equal(buildJql({ view: "mine", sprint: "future" }), "assignee = currentUser() AND sprint in futureSprints() ORDER BY updated DESC");
  assert.equal(buildJql({ view: "mine", sprint: 42 }), "assignee = currentUser() AND sprint = 42 ORDER BY updated DESC");
  assert.equal(buildJql({ view: "mine", sprint: "all" }), "assignee = currentUser() ORDER BY updated DESC");
});

// jira-integration-AC-7
test("reads the issue's sprints (latest first) from the sprint field", () => {
  const issue = parseIssue({ key: "A-1", fields: { summary: "S", customfield_10020: [
    { id: 41, name: "Sprint 41", state: "closed", startDate: "2026-11-03T09:00:00.000Z", endDate: "2026-11-17T09:00:00.000Z" },
    { id: 42, name: "Sprint 42", state: "active", startDate: "2026-11-17T09:00:00.000Z", endDate: "2026-12-01T09:00:00.000Z" },
  ] } }, "x.atlassian.net", "customfield_10020");
  assert.deepEqual(issue.sprints.map((s) => [s.id, s.name, s.state]), [[42, "Sprint 42", "active"], [41, "Sprint 41", "closed"]]);
  assert.equal(issue.sprints[0]!.start, "2026-11-17");
  assert.equal(issue.sprints[0]!.end, "2026-12-01");
});

// jira-integration-AC-9
test("turns a typed comment with @mentions into Jira rich text", () => {
  const adf = commentToAdf("Hi @Ana Pérez, can you check?\n\nThanks @Bob", { "Ana Pérez": "acc-ana", Bob: "acc-bob" });
  assert.deepEqual(adf, {
    type: "doc",
    version: 1,
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hi " }, { type: "mention", attrs: { id: "acc-ana", text: "@Ana Pérez" } }, { type: "text", text: ", can you check?" }] },
      { type: "paragraph", content: [{ type: "text", text: "Thanks " }, { type: "mention", attrs: { id: "acc-bob", text: "@Bob" } }] },
    ],
  });
});

// jira-integration-AC-9
test("finds the sprint and story points fields", () => {
  const f = jiraFields([
    { id: "customfield_10020", name: "Sprint", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } },
    { id: "customfield_10016", name: "Story point estimate", schema: { type: "number" } },
    { id: "customfield_10028", name: "Story Points", schema: { type: "number" } },
    { id: "summary", name: "Summary", schema: { type: "string" } },
  ]);
  assert.deepEqual(f, { sprint: "customfield_10020", points: ["customfield_10016", "customfield_10028"] });
});
