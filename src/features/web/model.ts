/** What the page bridge (src-tauri/src/web/bridge.js) reports, and how it is folded into lists. Pure. */
export type Level = "log" | "info" | "warn" | "error" | "debug";

export interface LogArg {
  s: string;
  /** Structured copy of an object argument, for expanding and saving it. */
  j?: unknown;
}

export interface LogEntry {
  n: number;
  t: number;
  level: Level | "input" | "result" | "divider";
  args: LogArg[];
  stack?: string;
  /** Uncaught errors, failed resources… (not console.error calls). */
  kind?: "error" | "rejection" | "resource" | "csp";
  src?: string;
  line?: number;
  col?: number;
}

export interface NetEntry {
  id: string;
  t: number;
  type: string;
  method: string;
  url: string;
  status?: number;
  statusText?: string;
  ok?: boolean;
  aborted?: boolean;
  err?: string;
  ms?: number;
  size?: number;
  ct?: string;
  reqHeaders?: Record<string, string>;
  reqBody?: string;
  resHeaders?: Record<string, string>;
  resBody?: string;
  stack?: string;
}

export interface ActEntry {
  t: number;
  type: "click" | "input" | "submit" | "nav";
  target: string;
  note?: string;
}

export interface PageLog {
  logs: LogEntry[];
  net: NetEntry[];
  acts: ActEntry[];
}

export interface StoreState {
  id: string;
  kind: string;
  name: string;
  state: unknown;
  restorable: boolean;
}

export interface PageState {
  url: string;
  title: string;
  at: number;
  frameworks: string[];
  local: Record<string, string>;
  session: Record<string, string>;
  cookies: Record<string, string>;
  stores: StoreState[];
}

export const emptyLog = (): PageLog => ({ logs: [], net: [], acts: [] });

const MAX_LOGS = 2000;
const MAX_NET = 800;
const MAX_ACTS = 800;
let seq = 0;

export const logEntry = (e: Omit<LogEntry, "n">): LogEntry => ({ ...e, n: ++seq });

type Raw = Record<string, unknown> & { k: string; t: number };

/** Applies one batch of bridge messages. Unknown kinds are ignored: the page can post anything. */
export function fold(p: PageLog, batch: Raw[]): PageLog {
  const logs: LogEntry[] = [];
  let acts: ActEntry[] | null = null;
  let net: NetEntry[] | null = null;
  let kept = p.logs;
  for (const e of batch) {
    if (e.k === "log" && Array.isArray(e.args)) {
      logs.push(logEntry({ t: e.t, level: e.level as Level, args: e.args as LogArg[], stack: e.stack as string | undefined }));
    } else if (e.k === "error") {
      logs.push(logEntry({ t: e.t, level: "error", kind: e.kind as LogEntry["kind"], args: [{ s: String(e.msg) }], stack: e.stack as string | undefined, src: e.src as string | undefined, line: e.line as number | undefined, col: e.col as number | undefined }));
    } else if (e.k === "doc") {
      logs.push(logEntry({ t: e.t, level: "divider", args: [{ s: String(e.url) }] }));
    } else if (e.k === "clear") {
      kept = [];
      logs.length = 0;
    } else if (e.k === "act") {
      (acts ??= []).push({ t: e.t, type: e.type as ActEntry["type"], target: String(e.target), note: e.note ? String(e.note) : undefined });
    } else if (e.k === "net") {
      net ??= [...p.net];
      const { k: _k, t, ...rest } = e;
      const i = net.findLastIndex((x) => x.id === e.id);
      if (i >= 0) net[i] = { ...net[i]!, ...(rest as Partial<NetEntry>) };
      else if (typeof e.url === "string") net.push({ ...(rest as unknown as NetEntry), t });
    }
  }
  return {
    logs: logs.length || kept !== p.logs ? [...kept, ...logs].slice(-MAX_LOGS) : p.logs,
    net: net ? net.slice(-MAX_NET) : p.net,
    acts: acts ? [...p.acts, ...acts].slice(-MAX_ACTS) : p.acts,
  };
}

export const failed = (n: NetEntry) => !n.aborted && (n.ok === false || (n.status ?? 0) >= 400);

/** The part of a log inside [from, to] (epoch ms). */
export const between = (p: PageLog, from: number, to: number): PageLog => ({
  logs: p.logs.filter((l) => l.t >= from && l.t <= to),
  net: p.net.filter((n) => n.t >= from && n.t <= to),
  acts: p.acts.filter((a) => a.t >= from && a.t <= to),
});

export interface Problem {
  key: string;
  title: string;
  kind: "error" | "network" | "warning";
  count: number;
  first: number;
  last: number;
  stack?: string;
  src?: string;
  line?: number;
  col?: number;
  net?: NetEntry;
}

const firstLine = (s: string) => s.split("\n")[0]!.trim();
/** Numbers and ids vary between repeats of one bug; without them the repeats group together. */
const shape = (s: string) => s.replace(/https?:\/\/[^\s)]+/g, (u) => u.replace(/[?#].*$/, "")).replace(/\b[0-9a-f]{8,}\b/gi, "#").replace(/\d+/g, "#");

/** Errors and failed requests, repeats grouped, latest first. */
export function problems(p: PageLog): Problem[] {
  const by = new Map<string, Problem>();
  const add = (x: Omit<Problem, "count" | "first" | "last">, t: number) => {
    const found = by.get(x.key);
    if (found) {
      found.count++;
      found.first = Math.min(found.first, t);
      found.last = Math.max(found.last, t);
    } else by.set(x.key, { ...x, count: 1, first: t, last: t });
  };
  for (const l of p.logs) {
    if (l.level !== "error") continue;
    const text = l.args.map((a) => a.s).join(" ");
    // Angular logs "ERROR" and then the error itself.
    const title = firstLine(text.replace(/^ERROR\s+/, "")) || "Error";
    add({ key: `e:${shape(title)}`, title, kind: "error", stack: l.stack, src: l.src, line: l.line, col: l.col }, l.t);
  }
  for (const n of p.net) {
    if (!failed(n)) continue;
    const path = n.url.replace(/[?#].*$/, "");
    add({ key: `n:${n.method} ${shape(path)} ${n.status ?? 0}`, title: `${n.method} ${path} → ${n.status || n.err || "failed"}`, kind: "network", stack: n.stack, net: n }, n.t);
  }
  return [...by.values()].sort((a, b) => b.last - a.last);
}

// ---- Secrets ----
const SECRET = /passw|^pass$|secret|token|authorization|cookie|api[-_]?key|session[-_]?id|^session$|jwt|bearer|credential|^otp$|^pin$|cvv|card[-_]?number/i;
const TOKENISH = /\b(eyJ[\w-]{8,}\.[\w-]+\.[\w-]+|(?:sk|pk|ghp|gho|xox[bp])[-_][\w-]{12,})\b|(Bearer|Basic)\s+[\w.~+/=-]{8,}/g;

const hideText = (s: string) => s.replace(TOKENISH, "[redacted]");

/** Copy with secrets replaced: by key name (at any depth, also inside JSON strings) and by token shape. */
export function redact(v: unknown, key = ""): unknown {
  if (v == null || typeof v === "boolean") return v;
  if (key && SECRET.test(key) && (typeof v !== "object")) return v === "" ? "" : "[redacted]";
  if (typeof v === "string") {
    if (/^\s*[[{]/.test(v)) {
      try {
        return JSON.stringify(redact(JSON.parse(v)));
      } catch {
        // Cut or invalid JSON: hide values of secret-looking keys textually.
        return hideText(v.replace(/("([^"\\]+)"\s*:\s*)"(?:[^"\\]|\\.)*"?/g, (m, head: string, k: string) => (SECRET.test(k) ? `${head}"[redacted]"` : m)));
      }
    }
    return hideText(v);
  }
  if (Array.isArray(v)) return v.map((x) => redact(x));
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]));
  return v;
}

/** URL without credentials or secret-looking query values. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = u.password = "";
    for (const k of [...u.searchParams.keys()]) if (SECRET.test(k) || k === "code") u.searchParams.set(k, "redacted");
    return hideText(u.href);
  } catch {
    return hideText(url);
  }
}

const redactForm = (s: string | undefined) =>
  s === undefined ? undefined : /^\s*[[{]/.test(s) ? (redact(s) as string) : hideText(s.replace(/(^|&)([^=&\s]+)=([^&]*)/g, (m, a: string, k: string) => (SECRET.test(k) ? `${a}${k}=[redacted]` : m)));

export const redactNet = (n: NetEntry): NetEntry => ({
  ...n,
  url: redactUrl(n.url),
  reqHeaders: redact(n.reqHeaders) as NetEntry["reqHeaders"],
  resHeaders: redact(n.resHeaders) as NetEntry["resHeaders"],
  reqBody: redactForm(n.reqBody),
  resBody: redactForm(n.resBody),
});

export const redactLog = (l: LogEntry): LogEntry => ({ ...l, args: l.args.map((a) => ({ s: redact(a.s) as string, ...(a.j === undefined ? {} : { j: redact(a.j) }) })) });

export const redactState = (s: PageState): PageState => ({
  ...s,
  url: redactUrl(s.url),
  local: redact(s.local) as Record<string, string>,
  session: redact(s.session) as Record<string, string>,
  cookies: Object.fromEntries(Object.keys(s.cookies).map((k) => [k, "[redacted]"])),
  stores: s.stores.map((x) => ({ ...x, state: redact(x.state) })),
});

// ---- Comparing states ----
export interface Change {
  path: string;
  before?: unknown;
  after?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Leaf differences between two values, as dotted paths. */
export function diff(a: unknown, b: unknown, path = "", out: Change[] = [], max = 300): Change[] {
  if (out.length >= max || same(a, b)) return out;
  if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path ? `${path}.${k}` : k, out, max);
  } else out.push({ path: path || "(root)", before: a, after: b });
  return out;
}

const unpack = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => { try { return [k, JSON.parse(v)]; } catch { return [k, v]; } }));

/** A page state as one tree, so two of them can be compared. */
export const flatten = (s: PageState) => ({
  url: s.url,
  localStorage: unpack(s.local),
  sessionStorage: unpack(s.session),
  cookies: s.cookies,
  ...Object.fromEntries(s.stores.map((x) => [x.id, x.state])),
});

/** "4200", "localhost:4200/x", "example.com" → a full address; null when it can't be one. */
export function toUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d{2,5}(\/|$)/.test(s)) return toUrl(`localhost:${s}`);
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|192\.168\.|10\.|[\w-]+\.(local|localhost|test)\b)/i.test(s);
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `${local ? "http" : "https"}://${s}`);
    return /^https?:$/.test(u.protocol) && (u.hostname.includes(".") || u.hostname === "localhost" || u.hostname.startsWith("[")) ? u.href : null;
  } catch {
    return null;
  }
}

export const clock = (ms: number) => {
  const s = Math.abs(ms) / 1000;
  return `${ms <= -50 ? "-" : ""}${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

export const bytes = (n?: number) => (n === undefined ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
