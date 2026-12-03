/** Pure Jenkins helpers (no I/O): URLs, job tree, parameters, builds, pipeline stages. */

export type JobKind = "folder" | "multibranch" | "pipeline" | "job";
export type BuildState = "success" | "failed" | "unstable" | "aborted" | "running" | "none";

export interface JenkinsJob {
  name: string;
  /** "folder/app/main" — slash-separated path of names. */
  fullName: string;
  kind: JobKind;
  state: BuildState;
}
export interface JenkinsParam {
  name: string;
  type: "string" | "choice" | "boolean" | "text" | "password";
  value: string;
  choices: string[];
  description: string;
}
export interface JenkinsBuild {
  number: number;
  state: BuildState;
  at: number;
  durationMs: number;
  by: string;
  params: Record<string, string>;
}
export interface JenkinsStage {
  name: string;
  state: BuildState;
  durationMs: number;
}

/** What people paste: "jenkins.acme.com/job/x/" → "https://jenkins.acme.com". Keeps a path prefix before /job/. */
export function cleanUrl(s: string): string {
  let u = s.trim().replace(/\s+/g, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  u = u.replace(/[?#].*$/, "").replace(/\/(job|view|blue|me|manage)\/.*$/, "").replace(/\/+$/, "");
  return u;
}
export const validUrl = (u: string) => /^https?:\/\/[^/@\s?#]+(\/[^?#@\s]*)?$/.test(u) && !u.endsWith("/");

/** Job names as the API returns them (a branch "feature/x" is named "feature%2Fx") → "job/a/job/feature%252Fx". */
export const jobPath = (segments: string[]) => segments.map((s) => `job/${encodeURIComponent(s)}`).join("/");

const KIND: [RegExp, JobKind][] = [
  [/MultiBranchProject|OrganizationFolder/, "multibranch"],
  [/Folder/, "folder"],
  [/WorkflowJob/, "pipeline"],
];
export const kindOf = (cls = ""): JobKind => KIND.find(([r]) => r.test(cls))?.[1] ?? "job";

/** Ball colour of a job → state ("blue_anime" = building). */
export function colorState(color = ""): BuildState {
  if (color.endsWith("_anime")) return "running";
  return ({ blue: "success", red: "failed", yellow: "unstable", aborted: "aborted" } as Record<string, BuildState>)[color] ?? "none";
}
/** Build result → state. */
export function resultState(result: string | null | undefined, building = false): BuildState {
  if (building || result == null) return building ? "running" : "none";
  return ({ SUCCESS: "success", FAILURE: "failed", UNSTABLE: "unstable", ABORTED: "aborted", NOT_BUILT: "none" } as Record<string, BuildState>)[result] ?? "none";
}

interface RawJob {
  name: string;
  _class?: string;
  color?: string;
  jobs?: RawJob[];
}
/** Tree query that reaches three folder levels in one call. */
export const JOBS_TREE = "jobs[name,_class,color,jobs[name,_class,color,jobs[name,_class,color]]]";

/** Flattens the folder tree; folders themselves are dropped, multibranch projects kept (their branches load on demand). */
export function flattenJobs(raw: RawJob[] = [], prefix: string[] = []): (JenkinsJob & { segments: string[] })[] {
  return raw.flatMap((j) => {
    const segments = [...prefix, j.name];
    const kind = kindOf(j._class);
    const self = { name: j.name, fullName: segments.join("/"), kind, state: colorState(j.color), segments };
    if (kind === "folder") return flattenJobs(j.jobs, segments);
    return [self];
  });
}

interface RawParamDef {
  name: string;
  type?: string;
  _class?: string;
  description?: string;
  choices?: string[];
  defaultParameterValue?: { value?: unknown } | null;
}
/** Parameter definitions of a job (`property[parameterDefinitions[…]]`). */
export function parseParams(property: { parameterDefinitions?: RawParamDef[] }[] = []): JenkinsParam[] {
  return property.flatMap((p) => p.parameterDefinitions ?? []).map((d) => {
    const t = `${d.type ?? ""} ${d._class ?? ""}`;
    const type: JenkinsParam["type"] = /Choice/.test(t) ? "choice" : /Boolean/.test(t) ? "boolean" : /Text/.test(t) ? "text" : /Password/.test(t) ? "password" : "string";
    const v = d.defaultParameterValue?.value;
    const choices = d.choices ?? [];
    return { name: d.name, type, value: v == null ? (choices[0] ?? "") : String(v), choices, description: d.description ?? "" };
  });
}

/** The parameter that takes a branch (BRANCH, GIT_BRANCH, branch_name, REF…). */
export const branchParam = (params: JenkinsParam[]) => params.find((p) => /branch|^ref$|^git_?ref$/i.test(p.name));

/** Query string for buildWithParameters. Booleans as "true"/"false". */
export const paramsQuery = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

interface RawBuild {
  number: number;
  result?: string | null;
  building?: boolean;
  timestamp?: number;
  duration?: number;
  actions?: ({ _class?: string; causes?: { userName?: string; shortDescription?: string }[]; parameters?: { name: string; value?: unknown }[] } | null)[];
}
export const BUILDS_TREE = "builds[number,result,building,timestamp,duration,actions[causes[userName,shortDescription],parameters[name,value]]]{0,15}";

export function parseBuild(b: RawBuild): JenkinsBuild {
  const acts = (b.actions ?? []).filter((a): a is NonNullable<typeof a> => !!a);
  const cause = acts.flatMap((a) => a.causes ?? [])[0];
  const params = Object.fromEntries(acts.flatMap((a) => a.parameters ?? []).map((p) => [p.name, p.value == null ? "" : String(p.value)]));
  return { number: b.number, state: resultState(b.result, b.building), at: b.timestamp ?? 0, durationMs: b.duration ?? 0, by: cause?.userName ?? cause?.shortDescription ?? "", params };
}

/** Pipeline stages from `wfapi/describe`. */
export function parseStages(d: { stages?: { name: string; status?: string; durationMillis?: number }[] }): JenkinsStage[] {
  const map: Record<string, BuildState> = { SUCCESS: "success", FAILED: "failed", UNSTABLE: "unstable", ABORTED: "aborted", IN_PROGRESS: "running", PAUSED_PENDING_INPUT: "running", NOT_EXECUTED: "none" };
  return (d.stages ?? []).map((s) => ({ name: s.name, state: map[s.status ?? ""] ?? "none", durationMs: s.durationMillis ?? 0 }));
}

/** Queue item → the build number once it has started (null while waiting), plus why it waits. */
export function queueState(q: { executable?: { number?: number } | null; cancelled?: boolean; why?: string | null }): { number: number | null; cancelled: boolean; why: string } {
  return { number: q.executable?.number ?? null, cancelled: !!q.cancelled, why: q.why ?? "" };
}
/** "https://j/queue/item/42/" → 42. */
export const queueId = (location: string | null | undefined) => Number(/\/queue\/item\/(\d+)/.exec(location ?? "")?.[1] ?? NaN) || null;

/** Jobs that look like they deploy a repo: name contains the repo name (case/sep-insensitive). */
export function jobsFor(jobs: JenkinsJob[], repo: string): JenkinsJob[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const r = norm(repo);
  return r ? jobs.filter((j) => norm(j.fullName).includes(r)) : [];
}

export const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

/** Console text → plain text: drops Jenkins' hidden console notes (ESC[8mha:…ESC[0m) and ANSI colours. */
export const cleanLog = (s: string) => s.replace(/\x1b\[8mha:[^\x1b]*\x1b\[0m/g, "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r(?!\n)/g, "");

const ERR = /✕|✖|\bFAIL\b|npm ERR!|\b(ERROR|FATAL|FAILURE|FAILED|Exception|exit code [1-9]|npm ERR!|error TS\d+|Error:|BUILD FAILED|Tests? failed|returned status code [1-9])/;
const NOISE = /^\[Pipeline\]|^Finished: FAILURE$/;
export const isErrorLine = (l: string) => ERR.test(l) && !NOISE.test(l.trim());
export const isWarnLine = (l: string) => /\b(WARN(ING)?|deprecated)\b/i.test(l);
/** Jenkins' own wrap-up ("script returned exit code 1"): true but useless — the cause is above it. */
const GENERIC = /script returned exit code|returned status code|^ERROR: Build step failed|^Finished:|^Build step '.*' marked build as failure/;
const STRONG = /npm ERR!|error TS\d+|\bERR!|\bFAIL\b|✕|✖|×|\bException\b|\bError:|\bERROR\b|\bFATAL\b|BUILD FAILED|Tests?:.*failed|failed with|Cannot find|not found|No such file|Permission denied|SyntaxError|TypeError|ReferenceError|Unauthorized|denied/;

/** Lines of one stage: from "[Pipeline] { (Name)" to its closing "[Pipeline] // stage". Whole log when not found. */
export function stageLines(lines: string[], stage?: string): { from: number; to: number } {
  if (stage) {
    const from = lines.findIndex((l) => l.trim() === `[Pipeline] { (${stage})`);
    if (from >= 0) {
      let to = lines.findIndex((l, i) => i > from && /^\[Pipeline\] \/\/ stage$/.test(l.trim()));
      if (to < 0) to = lines.length;
      return { from, to };
    }
  }
  return { from: 0, to: lines.length };
}

/**
 * The real cause of a failure: inside the failed stage, the first specific error (npm ERR!, a failing
 * test, an exception…) — not Jenkins' closing "script returned exit code 1". When the stage has no
 * recognisable error line, its last output lines (what ran right before it died).
 */
export function errorExcerpt(log: string, stage?: string, before = 4, after = 14): { line: number; lines: string[] } | null {
  const lines = log.split("\n");
  const { from, to } = stageLines(lines, stage);
  const real = (l: string) => !NOISE.test(l.trim()) && !GENERIC.test(l.trim());
  for (let i = from; i < to; i++) {
    if (real(lines[i]!) && STRONG.test(lines[i]!)) {
      const out = lines.slice(Math.max(from, i - before), Math.min(to, i + after)).filter((l) => !l.trim().startsWith("[Pipeline]"));
      return { line: i + 1, lines: out };
    }
  }
  // No specific error: the stage's last real output.
  const tail: number[] = [];
  for (let i = to - 1; i >= from && tail.length < 18; i--) if (lines[i]!.trim() && !lines[i]!.trim().startsWith("[Pipeline]")) tail.unshift(i);
  if (!tail.length) return null;
  return { line: tail[0]! + 1, lines: tail.map((i) => lines[i]!) };
}

/** Repo name from the checkout line ("Checking out git https://…/team/my-repo.git into …"). */
export const repoFromLog = (log: string) => /Checking out git \S*\/([^/\s]+?)(?:\.git)?\s/.exec(log)?.[1] ?? null;

/** After the first failure, stages that never ran (0 s, "failed") are really skipped. */
export function markSkipped(stages: JenkinsStage[]): (JenkinsStage & { skipped: boolean })[] {
  let failedSeen = false;
  return stages.map((s) => {
    const skipped = failedSeen && s.durationMs < 1000 && (s.state === "failed" || s.state === "none");
    if (s.state === "failed" && !skipped) failedSeen = true;
    return { ...s, skipped };
  });
}
