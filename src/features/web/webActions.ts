import { captures, web, type CaptureMeta } from "../../services/web";
import { useSessions } from "../../stores/sessionStore";
import { useTabs } from "../../stores/tabStore";
import { useWorkspaces } from "../../stores/workspaceStore";
import { toast } from "../../stores/toastStore";
import type { AgentSession, ID } from "../../types";
import { isEditor } from "../agents/registry";
import { sendText } from "../sessions/ptySession";
import { between, failed, problems, redact, type PageLog, type PageState, type Problem } from "./model";
import { buildReport, timeline, type Evidence } from "./report";
import { isLibrary, mapReference, originalPosition, parseStack, projectPath, type Frame, type SourceMap } from "./sourcemap";
import { callPage, film, live, nextReady, pageById, patchLive, readState, refreshCaptures, reload, statesOf, stopFilm, useWebLive, useWebPages } from "./webStore";

export const MAX_RECORDING_S = 300;
/** Without a recording, the log of the last minutes is what explains a capture. */
const RECENT_MS = 3 * 60_000;

const fail = (title: string) => (e: unknown) => toast({ kind: "error", title, detail: String(e instanceof Error ? e.message : e) });
const projectOf = (id: ID) => {
  const p = pageById(id)?.projectId;
  return p ? useWorkspaces.getState().projects[p] : undefined;
};

// ---- Where an error comes from ----
interface Script { map: SourceMap | null; base: string }
const scripts = new Map<string, Promise<Script>>();
export const forgetScripts = () => scripts.clear();

function script(id: ID, url: string): Promise<Script> {
  let s = scripts.get(url);
  if (!s) {
    s = (async () => {
      const ref = mapReference(await callPage<string>(id, "source", url, 10000), url);
      if (!ref) return { map: null, base: url };
      const text = "inline" in ref ? ref.inline : await callPage<string>(id, "source", ref.url, 15000);
      return { map: JSON.parse(text.replace(/^\)\]\}'[^\n]*\n/, "")) as SourceMap, base: "inline" in ref ? url : ref.url };
    })().catch(() => ({ map: null, base: url }));
    scripts.set(url, s);
  }
  return s;
}

export interface Place { path: string; line: number }

/** First line of your own code in a problem's stack, through source maps. */
export async function locate(id: ID, p: Pick<Problem, "stack" | "src" | "line" | "col">): Promise<Place | null> {
  const frames: Frame[] = parseStack(p.stack);
  if (!frames.length && p.src && p.line) frames.push({ fn: "", url: p.src, line: p.line, col: p.col ?? 1 });
  const root = projectOf(id)?.path;
  for (const f of frames.slice(0, 10)) {
    if (!/^https?:/.test(f.url)) continue;
    const { map, base } = await script(id, f.url);
    const pos = map && originalPosition(map, f.line, f.col);
    const path = projectPath(pos ? pos.source : f.url, base, root);
    if (path && !isLibrary(path) && !isLibrary(f.url)) return { path, line: pos ? pos.line : f.line };
  }
  return null;
}

async function locateAll(id: ID, log: PageLog): Promise<Record<string, string>> {
  const list = problems(log).slice(0, 12);
  const places = await Promise.all(list.map((p) => locate(id, p).catch(() => null)));
  return Object.fromEntries(list.flatMap((p, i) => (places[i] ? [[p.key, `${places[i].path}:${places[i].line}`]] : [])));
}

// ---- Captures ----
const exactState = (id: ID) => callPage<string>(id, "exact", pageById(id)?.watch ?? []).catch(() => undefined);
const pageInfo = (id: ID) => callPage<NonNullable<Evidence["info"]>>(id, "info").catch(() => null);

/** `exact`: the page's own full copy of its state, for restoring; it stays on this machine, out of the report. */
async function store(item: string, meta: Omit<CaptureMeta, "id">, evidence: Evidence, state: PageState | null, exact?: string) {
  await captures.save(item, {
    ...buildReport(evidence),
    // For the player: the story with times relative to the video.
    "timeline.json": JSON.stringify(timeline(evidence.log).map((r) => ({ ...r, t: r.t - evidence.startedAt, text: redact(r.text) }))),
    ...(state ? { "state.json": JSON.stringify({ ...state, exact }) } : {}),
    "meta.json": JSON.stringify(meta),
  });
  await refreshCaptures();
}

/** Screenshot and/or app state now, with the recent console and network. Returns the capture id. */
export async function capture(id: ID, kind: "shot" | "state", opts: { title?: string; note?: string; copy?: boolean; element?: Record<string, unknown> } = {}): Promise<string> {
  const page = pageById(id)!;
  const state = await readState(id).catch(() => null);
  const exact = state ? await exactState(id) : undefined;
  if (kind === "state" && !state) throw new Error("the page didn't answer; wait until it loads");
  const item = kind === "shot" ? await web.shot(id, !!opts.copy) : await captures.create("state");
  const now = Date.now();
  const log = between(live(id).log, now - RECENT_MS, now);
  const startedAt = Math.min(now, ...log.acts.slice(0, 1).map((x) => x.t), ...log.logs.slice(0, 1).map((x) => x.t), ...log.net.slice(0, 1).map((x) => x.t));
  const project = projectOf(id);
  const title = opts.title || page.title || page.url;
  await store(
    item,
    { kind, title, url: page.url, at: now, projectId: page.projectId, problems: problems(log).length, requests: log.net.length, stores: state?.stores.length },
    { title, url: page.url, note: opts.note, startedAt, endedAt: now, log, after: state, info: await pageInfo(id), screenshot: kind === "shot", project, element: opts.element, located: await locateAll(id, log) },
    state,
    exact,
  );
  return item;
}

export async function takeShot(id: ID) {
  patchLive(id, { busy: "shot" });
  try {
    await capture(id, "shot", { copy: true });
    toast({ kind: "success", title: "Screenshot copied", detail: "Also in Captures, with the console, network and stores" });
  } catch (e) {
    fail("Couldn't take the screenshot")(e);
  } finally {
    patchLive(id, { busy: undefined });
  }
}

export async function startRecording(id: ID) {
  if (live(id).recording || live(id).busy) return;
  patchLive(id, { busy: "starting" });
  try {
    const before = await readState(id).catch(() => null);
    patchLive(id, { recording: { startedAt: await film(id), before } });
  } catch (e) {
    fail("Couldn't start recording")(e);
  } finally {
    patchLive(id, { busy: undefined });
  }
}

/** Errors first: when stills are scarce, they are the ones to keep. */
const moments = (log: PageLog) => [...log.logs.filter((l) => l.level === "error").map((l) => l.t), ...log.net.filter(failed).map((n) => n.t + (n.ms ?? 0)), ...log.acts.map((a) => a.t)];

/** Saves video plus everything logged between two moments. */
async function saveFilm(id: ID, from: number, to: number, log: PageLog, before: PageState | null, after: PageState | null, note?: string, exact?: string): Promise<string> {
  const r = await web.recordCut(id, from, to, moments(log));
  const [info, located] = await Promise.all([pageInfo(id), locateAll(id, log)]);
  const page = pageById(id)!;
  const title = page.title || page.url;
  await store(
    r.item,
    { kind: "recording", title, url: page.url, at: r.startedAt, projectId: page.projectId, seconds: r.seconds, bytes: r.bytes, problems: problems(log).length, requests: log.net.length, stores: after?.stores.length },
    { title, url: page.url, note, startedAt: r.startedAt, endedAt: r.startedAt + r.seconds * 1000, log, before, after, info, stills: r.frames, video: true, project: projectOf(id), located },
    after,
    exact,
  );
  return r.item;
}

export async function stopRecording(id: ID): Promise<string | null> {
  const rec = live(id).recording;
  if (!rec) return null;
  patchLive(id, { recording: undefined, busy: "saving" });
  try {
    const end = Date.now();
    const after = await readState(id).catch(() => null);
    const item = await saveFilm(id, rec.startedAt, end, between(live(id).log, rec.startedAt, end), rec.before, after, undefined, after ? await exactState(id) : undefined);
    useWebLive.setState({ viewing: item });
    return item;
  } catch (e) {
    fail("Couldn't save the recording")(e);
    return null;
  } finally {
    patchLive(id, { busy: undefined });
    if (!useWebPages.getState().replay) await stopFilm(id);
  }
}

// ---- A piece of the session, chosen after the fact ----
export interface PieceOptions { console: boolean; network: boolean; stores: boolean; video: boolean; note?: string }

function pieceOf(id: ID, o: PieceOptions) {
  const { from, to } = live(id).piece ?? { from: 0 };
  const end = to ?? Date.now();
  const all = between(live(id).log, from, end);
  const log: PageLog = { acts: all.acts, logs: o.console ? all.logs : [], net: o.network ? all.net : [] };
  const start = Math.min(end, ...[all.acts[0], all.logs[0], all.net[0]].flatMap((x) => (x ? [x.t] : [])));
  return { from: Math.max(from, start), end, log };
}

/** App state around a piece: the last one seen before it, and the first one after. */
async function statesAround(id: ID, p: { from: number; end: number }, wanted: boolean) {
  if (!wanted) return { before: null, after: null };
  const seen = statesOf(id);
  const before = seen.findLast((s) => s.at <= p.from) ?? seen.find((s) => s.at <= p.end) ?? null;
  // Whatever was done after the piece isn't part of it.
  const next = live(id).log.acts.find((x) => x.t > p.end)?.t;
  const inside = next === undefined ? undefined : seen.findLast((s) => s.at > p.from && s.at < next);
  const after = inside ?? (await readState(id).catch(() => null)) ?? seen.at(-1) ?? null;
  return { before, after };
}

/** Keeps the chosen piece as a capture and returns its id. */
export async function savePiece(id: ID, o: PieceOptions): Promise<string> {
  const p = pieceOf(id, o);
  const { before, after } = await statesAround(id, p, o.stores);
  // A little more picture at the end shows what the last event did.
  if (o.video) return saveFilm(id, p.from, p.end + 1000, p.log, before, after, o.note);
  const page = pageById(id)!;
  const item = await web.shot(id, false);
  const title = page.title || page.url;
  await store(
    item,
    { kind: "shot", title, url: page.url, at: Date.now(), projectId: page.projectId, problems: problems(p.log).length, requests: p.log.net.length, stores: after?.stores.length },
    { title, url: page.url, note: o.note, startedAt: p.from, endedAt: p.end, log: p.log, before, after, info: await pageInfo(id), screenshot: true, project: projectOf(id), located: await locateAll(id, p.log) },
    after,
  );
  return item;
}

async function toClipboard(id: ID, evidence: Omit<Evidence, "title" | "url" | "info" | "project" | "located">) {
  const page = pageById(id)!;
  const text = buildReport({ title: page.title || page.url, url: page.url, info: await pageInfo(id), project: projectOf(id), located: await locateAll(id, evidence.log), inline: true, ...evidence })["report.md"]!;
  await navigator.clipboard.writeText(text);
}

/** The chosen piece as text, to paste anywhere. */
export async function copyPiece(id: ID, o: PieceOptions) {
  try {
    const p = pieceOf(id, o);
    await toClipboard(id, { startedAt: p.from, endedAt: p.end, log: p.log, note: o.note, ...(await statesAround(id, p, o.stores)) });
    toast({ kind: "success", title: "Session piece copied", detail: "Actions, console, network and stores, as text" });
  } catch (e) {
    fail("Couldn't copy it")(e);
  }
}

/** Chooses what led to a problem: from the last page load before it, at most a minute. */
export function pickPiece(id: ID, p: Problem) {
  const loaded = live(id).log.logs.findLast((l) => l.level === "divider" && l.t <= p.last)?.t ?? 0;
  patchLive(id, { piece: { from: Math.max(loaded, p.last - 60_000), to: p.last + 300 } });
  useWebPages.setState({ dock: "session", dockOpen: true });
}

/** Puts a page back as it was: storage, address, then app stores. */
export async function restoreState(id: ID, item: string) {
  patchLive(id, { busy: "restoring" });
  try {
    const saved = JSON.parse(await captures.text(item, "state.json")) as PageState & { exact?: string };
    const go = async (url: string) => {
      const ready = nextReady(id);
      const here = pageById(id)!.url;
      if (here === url) await reload(id, true);
      else {
        await web.open(id, url, HIDDEN);
        if (here.split("#")[0] === url.split("#")[0]) await reload(id, true); // a new #hash alone doesn't load the page
      }
      if (!(await ready)) throw new Error("the page didn't finish loading");
    };
    const origin = new URL(saved.url).origin;
    if (new URL(pageById(id)!.url).origin !== origin) await go(saved.url);
    await callPage(id, "restoreStorage", saved);
    if (saved.exact) {
      const ready = nextReady(id);
      await callPage(id, "arrive", saved.exact);
      if (!(await ready)) throw new Error("the page didn't finish loading");
      return toast({ kind: "success", title: "State restored", detail: "Anything that couldn't come back is listed in the console" });
    }
    // Pieces of a session keep the stores as they were seen, without the exact copy.
    await go(saved.url);
    let pending = saved.stores.filter((s) => s.restorable);
    // Lazy routes and stores can appear a moment after load.
    for (let i = 0; pending.length && i < 10; i++) {
      const left = await callPage<string[]>(id, "restoreStores", { stores: pending, paths: pageById(id)?.watch ?? [] });
      pending = pending.filter((s) => left.includes(s.id));
      if (pending.length) await new Promise((r) => setTimeout(r, 400));
    }
    const skipped = [...pending, ...saved.stores.filter((s) => !s.restorable)].map((s) => s.name);
    toast({ kind: "success", title: "State restored", detail: skipped.length ? `Not restored: ${skipped.slice(0, 4).join(", ")}${skipped.length > 4 ? "…" : ""}` : `${saved.stores.length} stores and browser storage` });
  } catch (e) {
    fail("Couldn't restore the state")(e);
  } finally {
    patchLive(id, { busy: undefined });
  }
}
const HIDDEN = { x: 0, y: 0, w: 1, h: 1, visible: false };

// ---- Agents ----
/** Agents that can take a capture: running, the page's project first. */
export function agentTargets(projectId?: ID): AgentSession[] {
  return useSessions.getState().agents.filter((a) => a.status === "running" && !isEditor(a.kind)).sort((a, b) => Number(b.projectId === projectId) - Number(a.projectId === projectId));
}

/** Copies the capture into the agent's folder and points the agent at it. */
export async function sendToAgent(item: string, agentId: ID, ask: string, submit: boolean) {
  try {
    const agent = useSessions.getState().agents.find((a) => a.id === agentId);
    const cwd = agent?.cwd ?? (agent && useWorkspaces.getState().projects[agent.projectId]?.path);
    if (!cwd) throw new Error("that agent's project is gone");
    await captures.share(item, cwd);
    // Only our own words go in the prompt; what the page said stays in the report, marked as data.
    const ok = await sendText(agentId, `${ask} Read .orbitr/${item}/report.md first: it links the frames, console, network and stores captured from the running app. `, submit);
    if (!ok) throw new Error("the agent isn't running");
    useTabs.getState().open({ type: "agent", id: agentId });
  } catch (e) {
    fail("Couldn't send it to the agent")(e);
  }
}

export async function fixWithAgent(id: ID, p: Problem, agentId: ID) {
  try {
    const item = await capture(id, "shot", { title: "Problem to fix", note: `Fix this one: ${redact(p.title)}` });
    await sendToAgent(item, agentId, "Find the root cause of the problem in this capture and fix it.", true);
  } catch (e) {
    fail("Couldn't capture the problem")(e);
  }
}

/** Lets the user point at an element; the capture then describes it (selector, component, styles). */
export async function pickElement(id: ID): Promise<string | null> {
  if (live(id).picking) {
    await callPage(id, "stopPick").catch(() => undefined);
    return null;
  }
  patchLive(id, { picking: true });
  try {
    await web.action(id, "focus");
    const el = await callPage<Record<string, unknown> | null>(id, "pick", null, 120_000);
    return el ? await capture(id, "shot", { title: `Element: ${String((el.component as { name?: string } | null)?.name ?? el.selector)}`, element: el }) : null;
  } catch (e) {
    fail("Couldn't pick an element")(e);
    return null;
  } finally {
    patchLive(id, { picking: false });
  }
}
