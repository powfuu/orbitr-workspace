import assert from "node:assert";
import { test } from "node:test";
import { commentThreads, defaultDestination, parseChecks, parseDiffstat, parsePr, repoFromRemote, reviewSummary, titleFromBranch } from "./bitbucketParse.ts";

test("finds workspace/repo in Bitbucket remotes only", () => {
  assert.deepEqual(repoFromRemote("git@bitbucket.org:mutuamm/appautospres-front.git"), { workspace: "mutuamm", repo: "appautospres-front" });
  assert.deepEqual(repoFromRemote("https://emoll@bitbucket.org/mutuamm/app-web.git"), { workspace: "mutuamm", repo: "app-web" });
  assert.deepEqual(repoFromRemote("https://bitbucket.org/team/repo"), { workspace: "team", repo: "repo" });
  assert.equal(repoFromRemote("https://github.com/a/b.git"), null);
});

test("parses a PR with reviewers and votes", () => {
  const pr = parsePr({
    id: 7, title: "UAPM-1 x", state: "OPEN", source: { branch: { name: "feature/UAPM-1" } }, destination: { branch: { name: "develop" } },
    reviewers: [{ uuid: "{a}", display_name: "Ana" }, { uuid: "{b}", display_name: "Bo" }],
    participants: [{ user: { uuid: "{a}", display_name: "Ana" }, role: "REVIEWER", approved: true, state: "approved" }, { user: { uuid: "{c}", display_name: "Cy" }, role: "PARTICIPANT", state: "changes_requested" }, { user: { uuid: "{d}" }, role: "PARTICIPANT" }],
  });
  assert.deepEqual(pr.reviewers.map((r) => [r.name, r.state, r.reviewer]), [["Ana", "approved", true], ["Bo", "pending", true], ["Cy", "changes", false]]);
  assert.deepEqual(reviewSummary(pr.reviewers), { approved: 1, changes: true, total: 2 });
});

test("threads comments, drops deleted", () => {
  const t = commentThreads([
    { id: 1, created_on: "2026-01-01T10:00:00Z", content: { raw: "first" } },
    { id: 2, created_on: "2026-01-01T11:00:00Z", parent: { id: 1 }, content: { raw: "reply" } },
    { id: 3, created_on: "2026-01-02T10:00:00Z", content: { raw: "inline" }, inline: { path: "a.ts", to: 4 } },
    { id: 4, deleted: true, created_on: "2026-01-03T10:00:00Z" },
  ]);
  assert.deepEqual(t.map((c) => c.id), [3, 1]);
  assert.equal(t[1]!.replies[0]!.body, "reply");
  assert.deepEqual(t[0]!.inline, { path: "a.ts", line: 4 });
});

test("files, checks, titles and destinations", () => {
  assert.deepEqual(parseDiffstat([{ status: "renamed", lines_added: 1, lines_removed: 2, old: { path: "a" }, new: { path: "b" } }, { status: "removed", old: { path: "c" }, new: null }]).map((f) => [f.path, f.old, f.status]), [["b", "a", "renamed"], ["c", null, "removed"]]);
  assert.deepEqual(parseChecks([{ state: "FAILED", name: "CI" }]).map((c) => c.state), ["failed"]);
  assert.equal(titleFromBranch("feature/uapm-185-derivacion-cita"), "UAPM-185 Derivacion cita");
  assert.equal(titleFromBranch("release/6.5.4"), "6.5.4");
  assert.equal(defaultDestination("feature/x", ["develop", "master"], "master"), "develop");
  assert.equal(defaultDestination("hotfix/1.2", ["develop", "master"], "master"), "master");
});

test("repos, branches, commits, files", async () => {
  const p = await import("./bitbucketParse.ts");
  const r = p.parseRepo({ full_name: "mutuamm/app-web", name: "App Web", is_private: true, mainbranch: { name: "develop" }, project: { name: "AUTOSPRES" }, updated_on: "2026-01-02T00:00:00Z" });
  assert.deepEqual([r.workspace, r.slug, r.mainBranch, r.project], ["mutuamm", "app-web", "develop", "AUTOSPRES"]);
  assert.equal(p.parseCommit({ hash: "abc", author: { raw: "Ana López <ana@x.es>" }, message: "fix: x\n\nbody\n" }).author, "Ana López");
  assert.equal(p.parseBranch({ name: "develop", target: { hash: "h", message: "first line\nsecond" } }).message, "first line");
  assert.deepEqual(p.parseEntries([{ type: "commit_file", path: "src/b.ts" }, { type: "commit_directory", path: "src/a" }]).map((e) => e.name), ["a", "b.ts"]);
  assert.deepEqual(p.pathCrumbs("a/b/c.ts").map((c) => c.path), ["a", "a/b", "a/b/c.ts"]);
  const g = p.groupByProject([{ ...r, project: "" }, r, { ...r, project: "ZETA" }]);
  assert.deepEqual(g.map((x) => x.project), ["AUTOSPRES", "ZETA", ""]);
});
