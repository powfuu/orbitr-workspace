# SDD-Lite Plan: jira-integration

## Goal

A read-only Jira Cloud section in Orbitr: see the issues behind your branches and your open work, read description / comments / images, and copy everything as agent-ready Markdown in one click.

## Scope

In scope:
- Connect: site (`*.atlassian.net`) + email in settings, API token in the macOS Keychain; disconnect.
- Sidebar section **Jira** below Terminals: issues whose key is in your projects' branch names, plus "Open Jira".
- Jira page (center tab): filters (assigned to me · from my branches · status · text/key search), issue list, issue detail (fields, description, comments, attachments with inline images).
- Copy: "Copy for agent" (whole issue as Markdown), copy description, copy a comment, copy key + title, copy an image.

Non-scope:
- Any write to Jira (transitions, comments, edits, assigning).
- Jira Server / Data Center, OAuth.
- Creating branches from issues; sending text into an agent automatically.

## Acceptance Criteria

- **jira-integration-AC-1**: Issue keys are extracted from branch names (`feature/UAAPT-9889-ic-ojo`, `UAPM-185-x`, `hotfix/6.5.3` → none), deduplicated, uppercase.
- **jira-integration-AC-2**: Jira rich text (ADF) converts to Markdown: paragraphs, headings, bullet/ordered lists, code blocks, inline code, bold/italic, links, mentions, media placeholders, tables.
- **jira-integration-AC-3**: "Copy for agent" Markdown contains key, title, type, status, priority, assignee, URL, description, comments (author + date) and attachment names.
- **jira-integration-AC-4**: Only `https://<name>.atlassian.net` sites and read-only REST paths (`search/jql`, `issue/<KEY>`, `myself`, attachment content) are accepted by the backend; anything else is refused.
- **jira-integration-AC-5**: The JQL for each filter is built correctly and user text is escaped (quotes / backslashes) so a search can't break out of the string.

## Test Plan

AC-tagged tests (`node --test`):
- AC-1: `src/features/jira/jiraParse.test.ts` — keys from branch names.
- AC-2: same file — ADF → Markdown cases.
- AC-3: same file — issue → agent Markdown.
- AC-5: same file — JQL builder + escaping.
- AC-4: `src-tauri/src/jira.rs` `#[cfg(test)]` — site and path validation (`cargo test jira`), tagged `// jira-integration-AC-4`.

Manual checks:
- Connect with a real token, list issues, open UAPM-185, copy for agent and paste.
- Images render in detail; copy image works.

Not testing:
- Live HTTP to Atlassian — needs a real account; validated manually.

## Implementation Plan

1. `src-tauri`: `jira.rs` — Keychain token (security-framework), site/path validation, `jira_connect` (verify via `/myself`, then store), `jira_disconnect`, `jira_get` (GET JSON), `jira_attachment` (bytes → data URL). Register commands.
2. `src/features/jira/jiraParse.ts` (+ test, TDD): branch keys, ADF→Markdown, issue model, agent Markdown, JQL builder.
3. `src/features/jira/jira.ts`: service + small Zustand store (connection, filters, cache); settings `jiraSite`, `jiraEmail`.
4. `src/components/jira/JiraView.tsx`: connect form, filters, list, detail with copy buttons and images.
5. Sidebar section + tab target `{ type: "jira"; key? }` wired in renderTarget / describeTab / Sidebar.

## Risks / Edge Cases

- Jira Cloud's new search endpoint is `/rest/api/3/search/jql` (old `/search` is being removed) — use the new one.
- Attachment images need auth → fetched through the backend, cached in memory, size-capped (10 MB).
- No token / expired token → clear error with "reconnect".
- Branch names without keys → section shows a hint, not an error.

## Assumptions

- Token stored only in the Keychain; site + email in app settings.
- Default list = assigned to me, unresolved, recently updated (50).
- Copy format is Markdown; images are copied one at a time (clipboard can't mix text + images reliably).

## Progress (paused 2026-11-30)

- [x] Step 2: `src/features/jira/jiraParse.ts` + tests (AC-1, 2, 3, 5 green).
- [x] Step 1: `src-tauri/src/commands/jira.rs` (Keychain, validated GET, attachments) + test (AC-4 green). Deps: base64 0.21, security-framework 3 (macOS).
- [ ] Step 3: service + store + settings (jiraSite, jiraEmail).
- [ ] Step 4: Jira page. User asked for designed screens for every state: login (connect), connected, empty (new account / no issues / no branch keys), loading, errors (bad token, offline, no access).
- [ ] Step 5: sidebar section below Terminals + tab target.
- [ ] Verify, commit, push, install.

- **jira-integration-AC-6** (added): inbox — comments by others on issues I'm assigned/reported/watching (30 days); @mentions of me flagged; unread tracking; system notification for new ones.

## Result

### AC Verification
| AC | Status | Evidence |
|---|---|---|
| AC-1 | PASS | jiraParse.test.ts "extracts issue keys from branch names" |
| AC-2 | PASS | jiraParse.test.ts "converts Jira rich text (ADF) to Markdown" |
| AC-3 | PASS | jiraParse.test.ts "builds agent-ready Markdown for an issue" |
| AC-4 | PASS | jira.rs `only_atlassian_sites_and_read_paths` (cargo test) |
| AC-5 | PASS | jiraParse.test.ts "builds JQL per filter and escapes user text" |
| AC-6 | PASS | jiraParse.test.ts "finds mentions of me and new comments from others" |

### Tests
- Ran: `npm test` (27 pass), `cargo test jira` (1 pass), `tsc --noEmit`, release build.
- Not run: live Jira calls (need the user's token) — manual check pending.

### Notes
- Coverage tooling not configured — 90% gate skipped.
- Jira Cloud has no public notifications API: the inbox is derived from comments (mentions + activity on your issues).

## Scope change (2026-11-30): editable

- **jira-integration-AC-7**: Sprint filter (current / upcoming / past + one / all) — jiraParse.test.ts.
- **jira-integration-AC-8**: Backend allows only the issue-page edits (transition, comment, PUT issue fields, assignee, move to sprint) plus reads — jira.rs `only_the_issue_page_edits_are_allowed`.
- **jira-integration-AC-9**: Comments with @mentions become Jira rich text; sprint / story points fields detected — jiraParse.test.ts.
- Status, sprint and assignee changes ask for confirmation; points, labels and comments are explicit actions. Reactions: not possible (no public API).
