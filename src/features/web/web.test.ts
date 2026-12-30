import assert from "node:assert";
import { test } from "node:test";
import { diagnose } from "./diagnose.ts";
import { between, diff, emptyLog, fold, problems, redact, redactUrl, toUrl, type PageState } from "./model.ts";
import { buildReport, timeline } from "./report.ts";
import { mapReference, originalPosition, parseStack, projectPath } from "./sourcemap.ts";

const T = 1_000_000;
const sample = () =>
  fold(emptyLog(), [
    { k: "doc", t: T, url: "http://localhost:4200/" },
    { k: "act", t: T + 100, type: "click", target: "button#pay", note: "Pay" },
    { k: "net", t: T + 110, id: "a", type: "fetch", method: "POST", url: "http://localhost:4200/api/pay?token=abc", reqHeaders: { authorization: "Bearer abcdefghijkl" }, reqBody: '{"password":"hunter2","qty":1}' },
    { k: "net", t: T + 200, id: "a", status: 500, ok: false, ms: 90, resBody: '{"error":"boom"}' },
    { k: "error", t: T + 260, kind: "error", msg: "TypeError: Cannot read properties of undefined (reading 'id')", stack: "TypeError: x\n    at pay (http://localhost:4200/main.js:10:5)" },
    { k: "error", t: T + 900, kind: "error", msg: "TypeError: Cannot read properties of undefined (reading 'id')" },
    { k: "whatever", t: T, evil: 1 },
  ]);

test("bridge batches fold into lists; requests merge by id", () => {
  const p = sample();
  assert.equal(p.net.length, 1);
  assert.equal(p.net[0]!.status, 500);
  assert.equal(p.net[0]!.t, T + 110, "keeps the start time");
  assert.equal(p.logs.length, 3);
  assert.equal(fold(p, [{ k: "clear", t: T }]).logs.length, 0);
  assert.equal(between(p, T + 250, T + 300).logs.length, 1);
});

test("problems are grouped and explained by what failed before", () => {
  const p = sample();
  const list = problems(p);
  assert.equal(list.length, 2);
  const err = list.find((x) => x.kind === "error")!;
  assert.equal(err.count, 2);
  assert.match(diagnose(err, p)!, /POST \/api\/pay failed \(500\) right before/);
  assert.match(diagnose(list.find((x) => x.kind === "network")!, p)!, /server failed/);
});

test("secrets never reach a report", () => {
  const state = (n: number): PageState => ({ url: "http://localhost:4200/?access_token=zzz", title: "", at: T, frameworks: [], local: { auth: '{"token":"tok-1","name":"Ana"}' }, session: {}, cookies: { sid: "cookie-secret" }, stores: [{ id: "Redux:cart", kind: "Redux", name: "cart", state: { items: n, apiKey: "k-123" }, restorable: true }] });
  const files = buildReport({ title: "Pay fails", url: "http://localhost:4200/?token=abc", startedAt: T, endedAt: T + 1000, log: sample(), before: state(1), after: state(2), stills: [0, 300, 1950] });
  const pasted = buildReport({ inline: true, title: "Pay fails", url: "http://localhost:4200/?token=abc", startedAt: T, endedAt: T + 1000, log: sample(), before: state(1), after: state(2), stills: [0, 300, 1950] });
  assert.match(pasted["report.md"]!, /## Requests/, "the clipboard version carries the requests");
  assert.doesNotMatch(pasted["report.md"]!, /## Files|zzz|tok-1|cookie-secret|k-123/, "and no files or secrets");
  const all = Object.values(files).join("\n");
  for (const s of ["hunter2", "abcdefghijkl", "token=abc", "tok-1", "cookie-secret", "k-123", "zzz"]) assert.ok(!all.includes(s), `leaked ${s}`);
  assert.match(files["report.md"]!, /`Redux:cart\.items`: 1 → 2/);
  assert.match(files["report.md"]!, /frames\/000300\.jpg/, "links the still that shows the error");
  assert.ok(all.includes("Ana"), "ordinary data stays");
  assert.deepEqual(redact({ discard: "x", passenger: "y", password: "z" }), { discard: "x", passenger: "y", password: "[redacted]" });
  assert.equal(redactUrl("https://u:p@x.dev/a?code=1&q=2"), "https://x.dev/a?code=redacted&q=2");
});

test("timeline is ordered and skips static files that loaded fine", () => {
  const p = fold(sample(), [{ k: "net", t: T + 50, id: "s", type: "script", method: "GET", url: "http://x/a.js", ok: true }]);
  const rows = timeline(p);
  assert.ok(!rows.some((r) => r.text.includes("a.js")));
  assert.ok(rows.every((r, i) => !i || rows[i - 1]!.t <= r.t));
});

test("diff lists leaf changes", () => {
  assert.deepEqual(diff({ a: { b: 1, c: [1, 2] } }, { a: { b: 2, c: [1, 2], d: 0 } }), [{ path: "a.b", before: 1, after: 2 }, { path: "a.d", before: undefined, after: 0 }]);
});

test("addresses", () => {
  assert.equal(toUrl("4200"), "http://localhost:4200/");
  assert.equal(toUrl("localhost:5173/a"), "http://localhost:5173/a");
  assert.equal(toUrl("example.com"), "https://example.com/");
  assert.equal(toUrl("192.168.1.5:3000"), "http://192.168.1.5:3000/");
  for (const bad of ["", "hello world", "javascript:alert(1)", "file:///etc/passwd"]) assert.equal(toUrl(bad), null, bad);
});

test("stacks of both engines, and source maps back to the project file", () => {
  assert.deepEqual(parseStack("Error: x\n    at go (http://h/a.js:1:9)\n    at http://h/b.js:2:3").map((f) => [f.fn, f.line, f.col]), [["go", 1, 9], ["(anonymous)", 2, 3]]);
  assert.deepEqual(parseStack("go@http://h/a.js:1:9\nhttp://h/b.js:2:3\n[native code]")[0], { fn: "go", url: "http://h/a.js", line: 1, col: 9 });
  // Line 1: col 0 → a.ts 1:0; col 4 → a.ts 3:2. Line 2: col 0 → a.ts 4:0
  const map = { sources: ["src/a.ts"], mappings: "AAAA,IAEE;AACF" };
  assert.deepEqual(originalPosition(map, 1, 6), { source: "src/a.ts", line: 3, col: 3 });
  assert.deepEqual(originalPosition(map, 2, 1), { source: "src/a.ts", line: 4, col: 1 });
  assert.equal(originalPosition(map, 9, 1), null);
  assert.deepEqual(mapReference("x\n//# sourceMappingURL=main.js.map", "http://h/js/main.js"), { url: "http://h/js/main.js.map" });
  assert.deepEqual(mapReference(`//# sourceMappingURL=data:application/json;base64,${btoa("{}")}`, "http://h/a.js"), { inline: "{}" });
  assert.equal(projectPath("App.tsx", "http://localhost:5173/src/App.tsx?t=1"), "src/App.tsx");
  assert.equal(projectPath("webpack:///./src/app/a.ts", "http://h/main.js"), "src/app/a.ts");
  assert.equal(projectPath("/@fs/Users/me/app/src/a.ts", "http://h/", "/Users/me/app"), "src/a.ts");
});
