import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { captures, web, type CaptureMeta } from "../../services/web";
import { isMac, isTauri } from "../../lib/platform";
import { uid } from "../../lib/id";
import { persistOptions } from "../../stores/persist";
import { useTabs } from "../../stores/tabStore";
import type { ID } from "../../types";
import { emptyLog, fold, logEntry, type LogArg, type PageLog, type PageState } from "./model";

export interface WebPage {
  id: ID;
  url: string;
  title: string;
  projectId?: ID;
  /** Viewport to try, e.g. "390x844"; empty = fill the pane. */
  size: string;
  /** Global paths read as stores besides the detected ones, e.g. "app.store". */
  watch: string[];
}

export type DockTab = "session" | "console" | "problems" | "network" | "state" | "captures";

/** Open pages, kept between launches. */
export const useWebPages = create<{
  pages: WebPage[];
  dock: DockTab;
  dockOpen: boolean;
  dockHeight: number;
  /** Film pages all the time, so any past piece of the session can carry video. */
  replay: boolean;
  /** A reload comes back to the same point: stores, services, route, forms and scroll. */
  keep: boolean;
  update: (id: ID, patch: Partial<WebPage>) => void;
}>()(
  persist(
    (set) => ({
      pages: [],
      dock: "console",
      dockOpen: true,
      dockHeight: 260,
      replay: false,
      keep: false,
      update: (id, patch) => set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
    }),
    { ...persistOptions, name: "orbitr.web" },
  ),
);

export interface Live {
  log: PageLog;
  loading: boolean;
  frameworks: string[];
  recording?: { startedAt: number; before: PageState | null };
  busy?: string;
  picking?: boolean;
  /** Since when there is picture to cut from (epoch ms). */
  filmedFrom?: number;
  /** Piece of the session chosen to send; no end = up to now. */
  piece?: { from: number; to?: number };
}

const fresh = (): Live => ({ log: emptyLog(), loading: false, frameworks: [] });
export const NO_LIVE = fresh();

/** What each page is doing right now. Not persisted. */
export const useWebLive = create<{ byId: Record<ID, Live>; items: CaptureMeta[]; viewing: string | null }>()(() => ({ byId: {}, items: [], viewing: null }));
export const live = (id: ID) => useWebLive.getState().byId[id] ?? NO_LIVE;
export const patchLive = (id: ID, patch: Partial<Live>) =>
  useWebLive.setState((s) => ({ byId: { ...s.byId, [id]: { ...(s.byId[id] ?? fresh()), ...patch } } }));
export const refreshCaptures = () => captures.list().then((items) => useWebLive.setState({ items }), () => undefined);

export const pageById = (id: ID) => useWebPages.getState().pages.find((p) => p.id === id);

/** Opens an address in a new web tab, or the start screen when there is none. */
export function openWeb(url = "", projectId?: ID) {
  const page: WebPage = { id: uid(), url, title: "", projectId, size: "", watch: [] };
  useWebPages.setState((s) => ({ pages: [...s.pages, page] }));
  useTabs.getState().open({ type: "web", id: page.id });
}

export function closeWeb(id: ID) {
  void web.close(id).catch(() => undefined);
  history.delete(id);
  useTabs.getState().closeWhere((t) => t.type === "web" && t.id === id);
  useWebPages.setState((s) => ({ pages: s.pages.filter((p) => p.id !== id) }));
  useWebLive.setState((s) => {
    const { [id]: _gone, ...byId } = s.byId;
    return { byId };
  });
}

// ---- Calls into the page ----
const waiting = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const readyWaiters = new Map<ID, Set<() => void>>();

function request<T>(id: ID, script: (call: string) => string, timeout: number): Promise<T> {
  const call = uid();
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => (waiting.delete(call), reject(new Error("the page didn't answer"))), timeout);
    const done = <A,>(f: (a: A) => void) => (a: A) => (window.clearTimeout(timer), waiting.delete(call), f(a));
    waiting.set(call, { resolve: done(resolve as (v: unknown) => void), reject: done(reject) });
    web.eval(id, script(JSON.stringify(call))).catch((e) => waiting.get(call)?.reject(new Error(String(e))));
  });
}

export const callPage = <T,>(id: ID, method: string, arg: unknown = null, timeout = 5000) =>
  request<T>(id, (c) => `window.__orbitr&&window.__orbitr.call(${c},${JSON.stringify(method)},${JSON.stringify(arg)})`, timeout);

export const readState = (id: ID) => callPage<PageState>(id, "state", pageById(id)?.watch ?? []);

/** App states seen along the session, so a piece of it can tell what changed. */
const history = new Map<ID, PageState[]>();
const looks = new Map<ID, number>();
const MAX_STATES = 30;
export const statesOf = (id: ID) => history.get(id) ?? [];
function lookAtState(id: ID, delay = 700) {
  window.clearTimeout(looks.get(id));
  looks.set(id, window.setTimeout(() => void readState(id).then((s) => history.set(id, [...statesOf(id), s].slice(-MAX_STATES)), () => undefined), delay));
}

export const FILM_MS = 300_000;
/** Starts filming if it isn't yet. Returns now, or the first moment with picture. */
export async function film(id: ID): Promise<number> {
  const t = await web.recordStart(id);
  if (!live(id).filmedFrom) patchLive(id, { filmedFrom: t });
  return t;
}
export async function stopFilm(id: ID) {
  if (live(id).recording) return;
  patchLive(id, { filmedFrom: undefined });
  await web.recordStop(id).catch(() => undefined);
}
export function setReplay(on: boolean) {
  useWebPages.setState({ replay: on });
  for (const [id, l] of Object.entries(useWebLive.getState().byId)) if (l.frameworks || l.log.logs.length) void (on ? film(id) : stopFilm(id)).catch(() => undefined);
}

const tellKeep = (id: ID, on: boolean) => callPage(id, "keep", { on, paths: pageById(id)?.watch ?? [] }).catch(() => undefined);
export function setKeep(on: boolean) {
  useWebPages.setState({ keep: on });
  for (const id of Object.keys(useWebLive.getState().byId)) void tellKeep(id, on);
}
/** Reloads; `clean` ignores "keep state" this once. */
export async function reload(id: ID, clean = false) {
  if (clean) await tellKeep(id, false);
  await web.action(id, "reload");
}

/** Resolves on the page's next "ready"; false after `timeout`. */
export const nextReady = (id: ID, timeout = 15000) =>
  new Promise<boolean>((resolve) => {
    const set = readyWaiters.get(id) ?? new Set();
    readyWaiters.set(id, set);
    const end = (ok: boolean) => (window.clearTimeout(timer), set.delete(hit), resolve(ok));
    const hit = () => end(true);
    const timer = window.setTimeout(() => end(false), timeout);
    set.add(hit);
  });

const compiles = (code: string) => {
  try {
    new Function(code); // only parsed here, never run: the code belongs to the page
    return true;
  } catch {
    return false;
  }
};

/** Runs what was typed at the console prompt inside the page. */
export async function runInPage(id: ID, code: string) {
  // Failures here are the user's typing, not the app's: shown in red but never counted as problems.
  const add = (level: "input" | "result", args: LogArg[], kind?: "error") =>
    patchLive(id, { log: { ...live(id).log, logs: [...live(id).log.logs, logEntry({ t: Date.now(), level, args, kind })] } });
  add("input", [{ s: code }]);
  const body = compiles(`return async()=>(${code}\n)`) ? `return (${code}\n)` : code;
  if (!compiles(`return async()=>{${body}\n}`)) return add("result", [{ s: "SyntaxError: this isn't valid JavaScript" }], "error");
  try {
    add("result", [await request<LogArg>(id, (c) => `window.__orbitr&&window.__orbitr.repl(${c},async()=>{${body}\n})`, 30000)]);
  } catch (e) {
    add("result", [{ s: e instanceof Error ? e.message : String(e) }], "error");
  }
}

// ---- Messages from pages ----
type Raw = Record<string, unknown> & { k: string; t: number };

function appShortcut(id: ID, e: Raw) {
  const key = String(e.key);
  if (/^r$/i.test(key)) return void reload(id, !!e.shift);
  void getCurrentWebview().setFocus().catch(() => undefined);
  if (/^l$/i.test(key)) return void window.setTimeout(() => document.querySelector<HTMLInputElement>(`[data-web-url="${id}"]`)?.select(), 30);
  window.dispatchEvent(new KeyboardEvent("keydown", { key, code: String(e.code), shiftKey: !!e.shift, metaKey: isMac, ctrlKey: !isMac, bubbles: true, cancelable: true }));
}

function onMessage(id: ID, body: string) {
  if (!pageById(id)) return;
  let batch: Raw[];
  try {
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) return;
    batch = parsed.filter((x): x is Raw => !!x && typeof x === "object" && typeof (x as Raw).k === "string").map((x) => ({ ...x, t: typeof x.t === "number" ? x.t : Date.now() }));
  } catch {
    return;
  }
  const { update } = useWebPages.getState();
  for (const e of batch) {
    if (e.k === "res") {
      const w = waiting.get(String(e.id));
      if (e.ok) w?.resolve(e.v);
      else w?.reject(new Error(String(e.err)));
    } else if (e.k === "title") update(id, { title: String(e.title) });
    else if (e.k === "url") update(id, { url: String(e.url), title: String(e.title) });
    else if (e.k === "doc") {
      patchLive(id, { loading: true });
      void tellKeep(id, useWebPages.getState().keep);
      if (/^https?:/.test(String(e.url))) update(id, { url: String(e.url) });
    } else if (e.k === "ready") {
      patchLive(id, { loading: false, frameworks: Array.isArray(e.frameworks) ? e.frameworks.map(String) : [] });
      readyWaiters.get(id)?.forEach((f) => f());
      lookAtState(id, 300);
      if (useWebPages.getState().replay && !live(id).filmedFrom) void film(id).catch(() => undefined);
    } else if (e.k === "popup" && /^https?:/.test(String(e.url))) openWeb(String(e.url), pageById(id)?.projectId);
    else if (e.k === "key") appShortcut(id, e);
    else if (e.k === "act") lookAtState(id);
  }
  const before = live(id).log;
  const log = fold(before, batch);
  if (log.logs !== before.logs || log.net !== before.net || log.acts !== before.acts) patchLive(id, { log });
}

export function startWeb() {
  if (!isTauri) return;
  void listen<{ id: string; body: string }>("web-message", (e) => onMessage(e.payload.id, e.payload.body));
  void refreshCaptures();
}
