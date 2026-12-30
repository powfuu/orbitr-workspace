// Orbitr's bridge: runs before any script of the page. Reports console, errors, network and user
// actions, and reads / restores app stores. It must never throw into the page or change its results.
(() => {
  "use strict";
  if (window.__orbitr) return;
  const ipc = window.ipc;
  if (!ipc) return;
  const J = JSON.stringify.bind(JSON);
  const later = window.setTimeout.bind(window);
  const baseline = new Set(Object.getOwnPropertyNames(window));
  const isMac = /Mac/.test(navigator.userAgent);
  const MAX_BODY = 20000;
  const cut = (s, n) => (s.length > n ? s.slice(0, n) + "… (" + s.length + " chars)" : s);
  const guard = (f) => { try { return f(); } catch { return undefined; } };

  // ---- Transport: small batches, flushed at once for anything urgent ----
  let queue = [];
  let timer = 0;
  const flush = () => {
    timer = 0;
    if (!queue.length) return;
    const batch = queue;
    queue = [];
    guard(() => ipc.postMessage(J(batch)));
  };
  const send = (e, now) => {
    e.t ??= Date.now();
    queue.push(e);
    if (now || queue.length > 200) flush();
    else timer ||= later(flush, 80);
  };

  // ---- Values → JSON. Special types are tagged ({$date}, {$map}, {$set}) so restore() can rebuild them ----
  const isSignal = (v) => typeof v === "function" && Object.getOwnPropertySymbols(v).some((s) => s.description === "SIGNAL");
  const isSubject = (v) => !!v && typeof v === "object" && typeof v.getValue === "function" && typeof v.next === "function";
  function toJson(value, { depth = 12, nodes = 60000 } = {}) {
    let count = 0;
    let lossy = false;
    const seen = new Set();
    const lose = (s) => ((lossy = true), s);
    const walk = (v, d) => {
      if (v === null || typeof v === "string" || typeof v === "boolean") return v;
      if (typeof v === "number") return Number.isFinite(v) ? v : lose(String(v));
      if (v === undefined) return undefined;
      if (typeof v === "bigint") return lose(v + "n");
      if (typeof v === "symbol") return lose(String(v));
      if (typeof v === "function") return isSignal(v) ? walk(guard(v), d) : undefined;
      if (++count > nodes || d > depth) return lose("…");
      if (seen.has(v)) return lose("[Circular]");
      if (v instanceof Date) return { $date: v.getTime() };
      if (v instanceof Error) return lose({ name: v.name, message: v.message, stack: v.stack });
      if (v instanceof Node) return lose(describe(v));
      if (v === window) return lose("[Window]");
      if (isSubject(v)) return walk(guard(() => v.getValue()), d);
      seen.add(v);
      let out;
      if (Array.isArray(v)) out = Array.from(v, (x) => walk(x, d + 1) ?? null);
      else if (v instanceof Map) out = { $map: [...v].map(([k, x]) => [walk(k, d + 1), walk(x, d + 1) ?? null]) };
      else if (v instanceof Set) out = { $set: [...v].map((x) => walk(x, d + 1) ?? null) };
      else if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) out = lose("[" + v.constructor.name + " " + v.byteLength + "]");
      else {
        const proto = Object.getPrototypeOf(v);
        if (proto && proto !== Object.prototype) lossy = true;
        out = {};
        for (const k of Object.keys(v)) {
          const x = walk(guard(() => v[k]), d + 1);
          if (x !== undefined) out[k] = x;
        }
      }
      seen.delete(v); // the same object twice is fine, only loops aren't
      return out;
    };
    return { value: walk(value, 0), get lossy() { return lossy; } };
  }
  function revive(v) {
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(revive);
    if ("$date" in v) return new Date(v.$date);
    if ("$map" in v) return new Map(v.$map.map(([k, x]) => [revive(k), revive(x)]));
    if ("$set" in v) return new Set(v.$set.map(revive));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
  }

  // ---- Console ----
  const text = (v) => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.stack && v.stack.includes(v.message) ? v.stack : v.name + ": " + v.message + (v.stack ? "\n" + v.stack : "");
    if (v instanceof Node) return describe(v);
    if (typeof v === "function" && !isSignal(v)) return "ƒ " + (v.name || "anonymous") + "()";
    if (v === null || typeof v !== "object") return String(v);
    return cut(J(toJson(v, { depth: 3, nodes: 200 }).value) ?? "undefined", 2000);
  };
  const arg = (v) => {
    const a = { s: cut(guard(() => text(v)) ?? "[unreadable]", 8000) };
    if (v && typeof v === "object" && !(v instanceof Error) && !(v instanceof Node)) a.j = guard(() => toJson(v, { depth: 6, nodes: 1500 }).value);
    return a;
  };
  // Applies %s %d %o… and drops %c styles, as a browser console does.
  const args = (list) => {
    if (typeof list[0] !== "string" || !/%[sdifoOc]/.test(list[0])) return list.map(arg);
    const rest = list.slice(1);
    const s = list[0].replace(/%([sdifoOc%])/g, (m, c) => (c === "%" ? "%" : !rest.length ? m : c === "c" ? (rest.shift(), "") : text(rest.shift())));
    return [{ s: cut(s, 8000) }, ...rest.map(arg)];
  };
  // Lines of this script inside a stack are noise: WebKit and Chromium both name these functions.
  const stackHere = () => (new Error().stack || "").split("\n").filter((l) => !/__orbitr|^Error/.test(l)).slice(0, 12).join("\n");
  for (const level of ["log", "info", "warn", "error", "debug", "table", "trace", "assert"]) {
    const original = console[level];
    if (typeof original !== "function") continue;
    console[level] = function __orbitrConsole(...a) {
      guard(() => {
        if (level === "assert") {
          if (a[0]) return;
          a = ["Assertion failed:", ...a.slice(1)];
        }
        const bad = level === "error" || level === "assert";
        const err = bad ? a.find((x) => x instanceof Error) : null;
        send({ k: "log", level: bad ? "error" : level === "table" ? "log" : level === "trace" ? "debug" : level, args: args(a), stack: bad || level === "warn" || level === "trace" ? err?.stack || stackHere() : undefined }, bad);
      });
      return original.apply(this, arguments);
    };
  }
  const clear = console.clear;
  console.clear = function () { send({ k: "clear" }); return clear.apply(this, arguments); };

  // ---- Errors ----
  window.addEventListener("error", (e) => guard(() => {
    const el = e.target;
    if (el && el !== window && el instanceof Element) {
      const url = el.currentSrc || el.src || el.href;
      if (url) send({ k: "error", kind: "resource", msg: "Failed to load <" + el.localName + "> " + url, src: String(url) }, true);
      return;
    }
    send({ k: "error", kind: "error", msg: e.message || String(e.error), stack: e.error?.stack, src: e.filename, line: e.lineno, col: e.colno }, true);
  }), true);
  window.addEventListener("unhandledrejection", (e) => guard(() => {
    const r = e.reason;
    send({ k: "error", kind: "rejection", msg: "Unhandled promise: " + (r instanceof Error ? r.name + ": " + r.message : text(r)), stack: r?.stack }, true);
  }));
  window.addEventListener("securitypolicyviolation", (e) => send({ k: "error", kind: "csp", msg: "Blocked by Content Security Policy (" + e.effectiveDirective + "): " + e.blockedURI, src: e.sourceFile, line: e.lineNumber, col: e.columnNumber }));
  // This engine has no native page dialogs: say so instead of failing silently.
  if (isMac) for (const [name, result] of [["alert", undefined], ["confirm", false], ["prompt", null]]) {
    window[name] = (m) => (send({ k: "log", level: "warn", args: [{ s: name + "(" + J(String(m ?? "")) + ") isn't shown in Orbitr's browser; it returned " + result }] }), result);
  }

  // ---- Network ----
  let netId = 0;
  const prefix = Math.random().toString(36).slice(2, 7);
  const abs = (u) => guard(() => new URL(u, document.baseURI).href) ?? String(u);
  const textual = (ct) => /json|text|xml|javascript|urlencoded|graphql/.test(ct || "") && !/event-stream/.test(ct || "");
  const headers = (h) => guard(() => Object.fromEntries(new Headers(h || {}))) ?? {};
  const bodyText = (b) => {
    if (b == null) return undefined;
    if (typeof b === "string") return cut(b, MAX_BODY);
    if (b instanceof URLSearchParams) return cut(String(b), MAX_BODY);
    if (b instanceof FormData) return cut([...b].map(([k, v]) => k + "=" + (v instanceof File ? "[file " + v.name + "]" : v)).join("&"), MAX_BODY);
    return "[" + (b.constructor?.name || "body") + "]";
  };
  const pageFetch = window.fetch;
  if (pageFetch) {
    window.fetch = function __orbitrFetch(input, init) {
      const started = performance.now();
      const id = prefix + ++netId;
      guard(() => {
        const req = input instanceof Request ? input : null;
        send({ k: "net", id, type: "fetch", method: (init?.method || req?.method || "GET").toUpperCase(), url: abs(req ? req.url : input), reqHeaders: headers(init?.headers || req?.headers), reqBody: bodyText(init?.body), stack: stackHere() });
      });
      const p = pageFetch.apply(this, arguments);
      p.then((res) => guard(() => {
        const ct = res.headers.get("content-type") || "";
        const done = { k: "net", id, status: res.status, statusText: res.statusText, ok: res.ok, ms: Math.round(performance.now() - started), ct, resHeaders: headers(res.headers) };
        const size = Number(res.headers.get("content-length")) || undefined;
        if (!textual(ct) || size > 2e6 || res.type === "opaque") return send({ ...done, size, ok: res.ok || res.type === "opaque" });
        send(done);
        res.clone().text().then((b) => send({ k: "net", id, size: b.length, resBody: cut(b, MAX_BODY) }), () => undefined);
      }), (err) => guard(() => send({ k: "net", id, status: 0, ok: false, aborted: err?.name === "AbortError", err: String(err?.message || err), ms: Math.round(performance.now() - started) }, true)));
      return p;
    };
  }
  const X = XMLHttpRequest.prototype;
  const { open: xOpen, send: xSend, setRequestHeader: xHeader } = X;
  const xhrs = new WeakMap();
  X.open = function (method, url) { guard(() => xhrs.set(this, { id: prefix + ++netId, method: String(method).toUpperCase(), url: abs(url), h: {} })); return xOpen.apply(this, arguments); };
  X.setRequestHeader = function (k, v) { guard(() => { const x = xhrs.get(this); if (x) x.h[String(k).toLowerCase()] = String(v); }); return xHeader.apply(this, arguments); };
  X.send = function (body) {
    guard(() => {
      const x = xhrs.get(this);
      if (!x) return;
      const started = performance.now();
      send({ k: "net", id: x.id, type: "xhr", method: x.method, url: x.url, reqHeaders: x.h, reqBody: bodyText(body), stack: stackHere() });
      let aborted = false;
      this.addEventListener("abort", () => (aborted = true));
      this.addEventListener("loadend", () => guard(() => {
        const ct = this.getResponseHeader("content-type") || "";
        let resBody;
        if (textual(ct)) resBody = guard(() => (this.responseType === "" || this.responseType === "text" ? this.responseText : this.responseType === "json" ? J(this.response) : undefined));
        const h = {};
        for (const l of this.getAllResponseHeaders().trim().split(/\r?\n/)) { const i = l.indexOf(":"); if (i > 0) h[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim(); }
        send({ k: "net", id: x.id, status: this.status, statusText: this.statusText, ok: this.status >= 200 && this.status < 400, aborted, err: this.status ? undefined : aborted ? "aborted" : "network error", ms: Math.round(performance.now() - started), ct, size: resBody?.length, resHeaders: h, resBody: resBody && cut(resBody, MAX_BODY) }, !this.status);
      }));
    });
    return xSend.apply(this, arguments);
  };
  const WS = window.WebSocket;
  if (WS) {
    window.WebSocket = new Proxy(WS, {
      construct(target, a, self) {
        const ws = Reflect.construct(target, a, self);
        guard(() => {
          const id = prefix + ++netId;
          const started = performance.now();
          let n = 0;
          send({ k: "net", id, type: "ws", method: "WS", url: String(ws.url || a[0]) });
          ws.addEventListener("open", () => send({ k: "net", id, status: 101, ok: true, ms: Math.round(performance.now() - started) }));
          ws.addEventListener("message", () => { n++; });
          ws.addEventListener("close", (e) => send({ k: "net", id, closed: true, resBody: "closed: " + e.code + " " + e.reason + " · " + n + " messages received", ...(e.wasClean || e.code === 1000 || e.code === 1001 ? {} : { ok: false, err: "closed with code " + e.code }) }));
        });
        return ws;
      },
    });
  }
  guard(() => new PerformanceObserver((list) => {
    for (const r of list.getEntries()) {
      if (r.initiatorType === "fetch" || r.initiatorType === "xmlhttprequest" || r.initiatorType === "beacon") continue;
      const status = r.responseStatus || undefined;
      send({ k: "net", t: Math.round(performance.timeOrigin + r.startTime), id: prefix + ++netId, type: r.initiatorType || "other", method: "GET", url: r.name, status, ok: !status || status < 400, ms: Math.round(r.duration), size: r.decodedBodySize || undefined });
    }
  }).observe({ type: "resource", buffered: true }));

  // ---- What the user did ----
  function describe(n) {
    if (!(n instanceof Element)) return n.nodeName;
    const id = n.id ? "#" + n.id : "";
    const testId = n.getAttribute("data-testid");
    const cls = typeof n.className === "string" ? n.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => "." + c).join("") : "";
    return n.localName + (id || (testId ? '[data-testid="' + testId + '"]' : cls));
  }
  const label = (n) => cut((n.getAttribute?.("aria-label") || n.innerText || n.getAttribute?.("placeholder") || n.getAttribute?.("name") || "").trim().replace(/\s+/g, " "), 60);
  const act = (type, target, note) => send({ k: "act", type, target, note });
  document.addEventListener("click", (e) => guard(() => {
    if (picking) return;
    const el = e.target.closest?.("a,button,input,select,textarea,label,[role],[onclick]") || e.target;
    act("click", describe(el), label(el));
  }), true);
  // What was typed is never recorded, only where and how much.
  document.addEventListener("change", (e) => guard(() => {
    const el = e.target;
    const v = el.type === "checkbox" || el.type === "radio" ? (el.checked ? "checked" : "unchecked") : String(el.value ?? "").length + " chars";
    act("input", describe(el), v);
  }), true);
  document.addEventListener("submit", (e) => guard(() => act("submit", describe(e.target))), true);
  const page = () => send({ k: "url", url: location.href, title: document.title });
  let href = location.href;
  const moved = () => { if (location.href !== href) { href = location.href; act("nav", href); page(); } };
  for (const m of ["pushState", "replaceState"]) {
    const original = history[m];
    history[m] = function () { const r = original.apply(this, arguments); guard(moved); return r; };
  }
  window.addEventListener("popstate", moved);
  window.addEventListener("hashchange", moved);
  window.addEventListener("pagehide", flush);

  // App shortcuts keep working while the page has the keyboard, unless the page uses them itself.
  window.addEventListener("keydown", (e) => {
    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.defaultPrevented || e.altKey || !/^([kbjtnwep,;/\\rld]|[1-9]|\[|\]|enter)$/i.test(e.key)) return;
    if (/^d$/i.test(e.key) || (/^l$/i.test(e.key) && e.shiftKey)) return;
    e.preventDefault();
    send({ k: "key", key: e.key, code: e.code, shift: e.shiftKey }, true);
  });

  // ---- Stores ----
  // Redux DevTools protocol: Redux, NgRx, NGXS, Zustand, Jotai… announce themselves to it.
  const linked = [];
  const SET = "@@orbitr/SET_STATE";
  const redux = (opts = {}) => (create) => (reducer, ...rest) => {
    const wrap = (r) => (s, a) => (a && a.type === SET ? a.state : r(s, a));
    const store = create(wrap(reducer), ...rest);
    const replace = store.replaceReducer;
    if (replace) store.replaceReducer = (r) => replace(wrap(r));
    linked.push({ kind: "Redux", name: opts.name || "Redux store", get: () => store.getState(), set: (state) => store.dispatch({ type: SET, state }) });
    return store;
  };
  const unlift = (s) => (s && s.computedStates ? s.computedStates[s.currentStateIndex]?.state : s);
  const ext = (opts) => redux(opts);
  ext.connect = (opts = {}) => {
    const subs = new Set();
    const ngrx = /ngrx/i.test(opts.name || "");
    const link = { kind: ngrx ? "NgRx" : /ngxs/i.test(opts.name || "") ? "NGXS" : "Devtools", name: opts.name || opts.store || "Store " + (linked.length + 1), state: undefined };
    link.get = () => link.state;
    link.set = subs && ((state) => {
      const msg = ngrx
        ? { type: "DISPATCH", payload: { type: "IMPORT_STATE", nextLiftedState: { monitorState: {}, nextActionId: 1, actionsById: { 0: { type: "PERFORM_ACTION", timestamp: Date.now(), action: { type: "@ngrx/store-devtools/recompute" } } }, stagedActionIds: [0], skippedActionIds: [], committedState: state, currentStateIndex: 0, computedStates: [{ state }], isLocked: false, isPaused: false } } }
        : { type: "DISPATCH", payload: { type: "JUMP_TO_STATE", actionId: 0 }, state: J(state) };
      subs.forEach((f) => f(msg));
      link.state = state;
    });
    linked.push(link);
    link.ngrx = ngrx;
    return {
      init: (s) => { if (s !== undefined) link.state = unlift(s); },
      send: (a, s) => { if (s !== undefined) link.state = unlift(s); },
      subscribe: (f) => { subs.add(f); later(() => guard(() => f({ type: "START" })), 0); return () => subs.delete(f); },
      unsubscribe: () => subs.clear(),
      error: () => undefined,
    };
  };
  ext.send = (a, s, opts) => { const l = linked.find((x) => x.ngrx) ?? linked.find((x) => x.name === opts?.name); if (l && s) l.state = unlift(s); };
  ext.disconnect = () => undefined;
  ext.open = () => undefined;
  const compose = (...f) => (f.length ? f.reduce((a, b) => (...x) => a(b(...x))) : (x) => x);
  const define = (k, value) => guard(() => Object.defineProperty(window, k, { value, configurable: true, writable: true, enumerable: false }));
  define("__REDUX_DEVTOOLS_EXTENSION__", ext);
  define("__REDUX_DEVTOOLS_EXTENSION_COMPOSE__", (...a) => (a.length === 1 && typeof a[0] === "object" ? (...f) => compose(...f, redux(a[0])) : compose(...a, redux())));

  /** Anything with a recognisable store API → { get, set }. */
  const adapt = (v) => {
    if (!v || (typeof v !== "object" && typeof v !== "function")) return null;
    if (isSignal(v)) return { get: () => v(), set: typeof v.set === "function" ? (s) => v.set(s) : null };
    if (typeof v.getState === "function") return { get: () => v.getState(), set: typeof v.setState === "function" ? (s) => v.setState(s, typeof v.dispatch !== "function") : null };
    if (typeof v.$patch === "function") return { get: () => v.$state, set: (s) => v.$patch(s) };
    if (typeof v.replaceState === "function" && "state" in v) return { get: () => v.state, set: (s) => v.replaceState(s) };
    if (isSubject(v)) return { get: () => v.getValue(), set: (s) => v.next(s) };
    if (typeof v.getQueryCache === "function") return { get: () => Object.fromEntries(v.getQueryCache().getAll().map((q) => [q.queryHash, q.state.data])), set: (s) => v.getQueryCache().getAll().forEach((q) => q.queryHash in s && v.setQueryData(q.queryKey, s[q.queryHash])) };
    return null;
  };

  // Angular: every service already created that holds signals or BehaviorSubjects, plus page components.
  const FRAMEWORK = /^(ɵ|Router$|RouterScroller|NavigationTransitions|ApplicationRef|ApplicationInit|ChangeDetection|NgZone|Renderer|DomRenderer|EventManager|HttpXsrf|HttpClient|PendingTasks|TestabilityRegistry|Testability|Location|Platform|Injector|ActivatedRoute|ChildrenOutletContexts|StateManager|HistoryStateManager|ViewportScroller|Title|Meta|AfterRender|StoreDevtools|DevtoolsDispatcher|ReducerManager|ActionsSubject|ScannedActions|State$|Store$|Effects|Mat|Cdk|_|StandaloneService|ImagePerformance|PathLocation|HashLocation|DomSanitizer|KeyEvents|DomEvents|SharedStyles|CachedInjector|Router[A-Z]|DefaultUrl|UrlSerializer|Transition|Animation|IonicRouteStrategy|NavController$|DomController$|Config$|AngularDelegate|HttpInterceptor|HttpHandler|HttpBackend|FormBuilder|.*FormBuilder$|RadioControl|DefaultTitle|DefaultPreload|NoPreload|PreloadAll|ZoneStable|IterableDiffers|KeyValueDiffers|FakeNavigation|DeferBlock|AsyncStack)/;
  const isForm = (v) => !!v && typeof v === "object" && typeof v.patchValue === "function" && "valueChanges" in v;
  const isPlain = (v) => typeof v !== "function" && typeof v !== "symbol" && (v === null || typeof v !== "object" || Array.isArray(v) || v instanceof Date || v instanceof Map || v instanceof Set || Object.getPrototypeOf(v) === Object.prototype);
  // Classes that come from node_modules: their insides are never saved or restored.
  const library = new Set();
  const nativeCode = (f) => /\[native code\]/.test(Function.prototype.toString.call(f));
  /** An object of one of the app's model classes: data with methods, not a service, a view or a library handle. */
  const isModel = (v, deep = 0) => {
    if (!v || typeof v !== "object" || isPlain(v)) return false;
    const c = v.constructor;
    if (typeof c !== "function" || !c.name || c.ɵfac || c.ɵprov || c.ɵcmp || c.ɵdir || c.ɵmod || nativeCode(c)) return false;
    if (["subscribe", "unsubscribe", "nativeElement", "nodeType", "then", "jquery", "getState", "patchValue"].some((k) => k in v)) return false;
    if (library.has(c)) return false;
    // Holding on to services, streams or views makes it machinery, not data.
    return Object.keys(v).every((k) => { const x = guard(() => v[k]); return typeof x !== "function" && (isPlain(x) || deep > 3 || isModel(x, deep + 1)); });
  };
  /** Every piece of data an instance holds → how to read and write it. Injected services and DOM are skipped. */
  const fields = (inst) => {
    const out = {};
    // What a parent passes in comes back with the parent.
    const inputs = new Set(Object.entries(inst.constructor?.ɵcmp?.inputs ?? {}).flatMap(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
    for (const k of Object.getOwnPropertyNames(inst)) {
      if (/^(ɵ|__|_ng)/.test(k) || inputs.has(k)) continue;
      const v = guard(() => inst[k]);
      if (isSignal(v)) out[k] = { live: true, get: () => v(), set: typeof v.set === "function" ? (x) => v.set(x) : null };
      else if (isSubject(v)) out[k] = { live: true, get: () => v.getValue(), set: (x) => v.next(x) };
      else if (isForm(v)) out[k] = { live: true, get: () => (v.getRawValue ? v.getRawValue() : v.value), set: (x) => v.patchValue(x) };
      else if (v !== undefined && (isPlain(v) || isModel(v))) out[k] = { get: () => inst[k], set: (x) => { inst[k] = x; } };
    }
    return out;
  };
  // Values each instance had when first seen: tells what the flow changed from what the code says.
  const firstSeen = new WeakMap();
  const json = (v) => guard(() => J(toJson(v, { depth: 8, nodes: 20000 }).value));
  const instance = (kind, name, inst) => {
    const all = fields(inst);
    const source = Object.getOwnPropertySymbols(inst).find((x) => /STATE_SOURCE/.test(x.description || ""));
    if (!Object.keys(all).length) return null;
    if (!firstSeen.has(inst)) firstSeen.set(inst, Object.fromEntries(Object.entries(all).map(([k, f]) => [k, json(f.get())])));
    return {
      kind: source ? "SignalStore" : kind,
      name,
      get: () => Object.fromEntries(Object.entries(all).map(([k, f]) => [k, guard(f.get)])),
      /** Its data, field by field. */
      whole: () => Object.fromEntries(Object.entries(all).filter(([, f]) => f.set).map(([k, f]) => [k, guard(f.get)])),
      /** Fields still as the code left them. */
      untouched: () => Object.entries(all).filter(([k, f]) => firstSeen.get(inst)[k] === json(guard(f.get))).map(([k]) => k),
      set: (state) => {
        const src = source && inst[source];
        for (const [k, v] of Object.entries(state)) {
          const signal = src && !isSignal(src) && isSignal(src[k]) ? src[k] : null;
          if (signal) signal.set?.(v);
          else if (all[k]) guard(() => all[k].set?.(v));
          else if (!(k in inst)) inst[k] = v; // declared but not assigned yet: "private item: Item;"
        }
        if (src && isSignal(src) && typeof src.set === "function") src.set({ ...src(), ...Object.fromEntries(Object.entries(state).filter(([k]) => k in src())) });
        if (kind === "Component") guard(() => window.ng.applyChanges(inst));
      },
    };
  };
  const className = (v) => String(v.constructor?.name || "").replace(/^_/, "");
  const isService = (v) => !!v && typeof v === "object" && !!(v.constructor?.ɵprov || v.constructor?.ɵfac) && !!className(v) && !library.has(v.constructor) && !FRAMEWORK.test(className(v));
  const injectors = () => { const root = document.querySelector("[ng-version]"); return (root && guard(() => window.ng.ɵgetInjectorResolutionPath(window.ng.getInjector(root)))) || []; };
  /** Hears about each service right after its constructor, before anyone uses it. */
  let onBirth = null;
  const hooked = new WeakSet();
  function hookInjectors() {
    for (const inj of injectors()) {
      const records = inj?.records;
      if (!(records instanceof Map) || hooked.has(records)) continue;
      hooked.add(records);
      const hear = (r) => {
        if (!r || typeof r !== "object" || r.multi || !("value" in r)) return;
        let value = r.value;
        if (isService(value)) return void guard(() => onBirth?.(value));
        guard(() => Object.defineProperty(r, "value", { configurable: true, enumerable: true, get: () => value, set: (v) => { value = v; if (isService(v)) guard(() => onBirth?.(v)); } }));
      };
      records.forEach(hear);
      const set = records.set;
      records.set = function (k, r) { hear(r); return set.call(this, k, r); };
    }
  }
  function angular() {
    const ng = window.ng;
    const root = document.querySelector("[ng-version]");
    if (!ng?.getComponent || !root) return [];
    const out = [];
    const seen = new Set();
    // Services provided by a component or a lazy route are only reachable through who injected them.
    const service = (name, v, deep = 0) => {
      if (seen.has(v) || !isService(v) || !name) return;
      seen.add(v);
      const s = guard(() => instance("Service", name, v));
      if (s) out.push(s);
      if (deep < 3) injected(v, deep + 1);
    };
    const injected = (inst, deep) => {
      for (const k of Object.getOwnPropertyNames(inst)) guard(() => {
        const v = inst[k];
        if (v && typeof v === "object" && !isPlain(v)) service(className(v), v, deep);
      });
    };
    let ngrx = null;
    guard(() => {
      const core = {};
      for (const inj of injectors()) for (const [token, rec] of inj?.records ?? []) {
        const v = rec?.value;
        const name = String(token?.name || "").replace(/^_/, "");
        if (v && /^(Store|State|ReducerManager)$/.test(name)) core[name] ??= v;
        service(className(v ?? {}), v);
      }
      // NgRx without its devtools: the reducer learns to accept a whole state.
      if (core.Store && core.State?.getValue && core.ReducerManager?.getValue && !linked.some((l) => l.ngrx)) ngrx = {
        kind: "NgRx", name: "NgRx Store", get: () => core.State.getValue(),
        set: (state) => { const r = core.ReducerManager.getValue(); core.ReducerManager.next((st, a) => (a && a.type === SET ? a.state : r(st, a))); core.Store.dispatch({ type: SET, state }); },
      };
    });
    if (ngrx) out.unshift(ngrx);
    const count = new Map();
    for (const el of document.querySelectorAll("*")) {
      if (out.length > 150) break;
      if (!el.localName.includes("-") && el !== root) continue;
      const c = guard(() => ng.getComponent(el));
      if (!c || library.has(c.constructor) || /^(ion|mat|cdk|p|ng|ngx|nz|nb|igx|kendo|router)-/.test(el.localName)) continue;
      const base = c.constructor.name.replace(/^_/, "");
      const n = (count.get(base) ?? 0) + 1;
      count.set(base, n);
      injected(c, 0);
      if (n > 20) continue; // long lists of rows
      const s = guard(() => instance("Component", n > 1 ? base + " #" + n : base, c));
      if (s && Object.keys(guard(s.get) ?? {}).length) out.push({ ...s, hidden: !!el.closest(".ion-page-hidden") });
    }
    return out;
  }
  function vue() {
    const el = [...document.querySelectorAll("[data-v-app], #app, #__nuxt, body > div")].find((e) => e.__vue_app__);
    const g = el?.__vue_app__?.config?.globalProperties;
    const out = [];
    if (g?.$pinia?._s) for (const [id, s] of g.$pinia._s) out.push({ kind: "Pinia", name: id, get: () => s.$state, set: (v) => s.$patch(v) });
    if (g?.$store?.replaceState) out.push({ kind: "Vuex", name: "Vuex store", ...adapt(g.$store) });
    return out;
  }
  const fiberKey = (el, p) => Object.keys(el).find((k) => k.startsWith(p));
  const reactRoot = () => [...document.querySelectorAll("body, body > *, body > * > *")].find((e) => fiberKey(e, "__reactContainer$"));
  function react() {
    const el = reactRoot();
    if (!el) return [];
    const out = [];
    const seen = new Set();
    const stack = [el[fiberKey(el, "__reactContainer$")]];
    for (let n = 0; stack.length && n < 30000; n++) {
      const f = stack.pop();
      if (!f) continue;
      const v = f.memoizedProps?.value;
      if (f.tag === 10 && v && typeof v === "object") for (const [k, c] of [["", v], ...Object.entries(v)]) {
        if (!c || seen.has(c) || typeof c !== "object") continue;
        if (typeof c.getState !== "function" && typeof c.getQueryCache !== "function") continue;
        seen.add(c);
        out.push({ kind: c.getQueryCache ? "TanStack Query" : c.dispatch ? "Redux" : "Zustand", name: c.getQueryCache ? "Query cache" : k && k !== "store" ? k : "Context store", ...adapt(c) });
      }
      stack.push(f.sibling, f.child);
    }
    const query = guard(() => (window.__TANSTACK_QUERY_CLIENT__ ? adapt(window.__TANSTACK_QUERY_CLIENT__) : null));
    if (query && !out.some((o) => o.kind === "TanStack Query")) out.push({ kind: "TanStack Query", name: "Query cache", ...query });
    return out;
  }
  const at = (path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), window);
  function globals(paths) {
    const out = [];
    for (const k of Object.getOwnPropertyNames(window)) {
      if (baseline.has(k) || k.startsWith("__") || k === "ng" || paths.includes(k)) continue;
      const v = guard(() => window[k]);
      const a = guard(() => adapt(v));
      if (a) out.push({ kind: "Global", name: "window." + k, ...a });
      // A plain object is only a store when its name says so.
      else if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype && /store|state/i.test(k)) out.push({ kind: "Global", name: "window." + k, get: () => v, set: (s) => Object.assign(v, s) });
    }
    for (const p of paths) {
      const v = guard(() => at(p));
      if (v === undefined) continue;
      out.push({ kind: "Watched", name: p, ...(guard(() => adapt(v)) ?? { get: () => at(p), set: (s) => { const i = p.lastIndexOf("."); const o = i < 0 ? window : at(p.slice(0, i)); o[p.slice(i + 1)] = s; } }) });
    }
    return out;
  }
  // Classic scripts: "const store = new Store()" lives outside window. Names come from the scripts' text.
  let scriptNames = [];
  const lexical = (name) => guard(() => (0, eval)("typeof " + name + " === 'undefined' ? undefined : " + name));
  async function readScripts() {
    if (window.ng || document.querySelector("script[type=module]")) return;
    const found = new Set();
    for (const el of [...document.scripts].slice(0, 400)) {
      if (el.type && !/javascript/.test(el.type)) continue;
      if (el.src && new URL(el.src).origin !== location.origin) continue;
      const code = el.src ? await pageFetch.call(window, el.src, { cache: "force-cache" }).then((r) => r.text(), () => "") : el.text;
      for (const m of code.matchAll(/(?:^|[;,}\s])([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+[A-Z]|\{|\(?function|\(\s*\(?)/g)) found.add(m[1]);
    }
    scriptNames = [...found].filter((n) => !baseline.has(n)).filter((n) => { const v = lexical(n); return v && typeof v === "object" && !adapt(v) && (isPlain(v) || className(v)); }).slice(0, 500);
    scripts();
  }
  const scripts = () => {
    const seen = new Set();
    return scriptNames.flatMap((name) => {
      const v = lexical(name);
      if (!v || typeof v !== "object" || Array.isArray(v) || seen.has(v) || v.jquery || v instanceof Node) return [];
      seen.add(v);
      const s = guard(() => instance("Script", name, v));
      return s && (/store|state|data/i.test(name) || s.untouched().length < Object.keys(s.get()).length) ? [s] : [];
    }).sort((a, b) => /store|state/i.test(b.name) - /store|state/i.test(a.name));
  };
  function stores(paths = []) {
    const direct = [...vue(), ...react()];
    // A Redux store found both ways is listed once, through devtools (which can also restore it).
    const states = linked.map((l) => guard(l.get));
    const all = [...linked, ...direct.filter((d) => !states.includes(guard(d.get))), ...angular(), ...scripts(), ...globals(paths).filter((g) => !scriptNames.includes(g.name.replace("window.", "")))];
    const names = new Map();
    return all.map((s) => {
      const key = s.kind + ":" + s.name;
      const n = (names.get(key) ?? 0) + 1;
      names.set(key, n);
      return { ...s, id: n > 1 ? key + "#" + n : key };
    });
  }
  const dump = (area) => guard(() => Object.fromEntries(Array.from({ length: area.length }, (_, i) => area.key(i)).map((k) => [k, area.getItem(k)]))) ?? {};
  const cookies = () => Object.fromEntries((guard(() => document.cookie) || "").split("; ").filter(Boolean).map((c) => { const i = c.indexOf("="); return i < 0 ? [c, ""] : [c.slice(0, i), c.slice(i + 1)]; }));

  const frameworks = () => {
    const f = [];
    const ng = document.querySelector("[ng-version]")?.getAttribute("ng-version");
    if (ng) f.push("Angular " + ng);
    if (reactRoot()) f.push("React");
    const v = [...document.querySelectorAll("[data-v-app], #app, #__nuxt")].find((e) => e.__vue_app__)?.__vue_app__.version;
    if (v) f.push("Vue " + v);
    if (window.next?.version) f.push("Next.js " + window.next.version);
    if (window.__svelte || document.querySelector('[class*="svelte-"]')) f.push("Svelte");
    return f;
  };

  // ---- Element picker ----
  let picking = null;
  const component = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = guard(() => window.ng?.getComponent?.(n));
      if (c) return { name: c.constructor.name.replace(/^_/, "") };
      if (n.__svelte_meta?.loc) return { name: n.__svelte_meta.loc.file, file: n.__svelte_meta.loc.file + ":" + n.__svelte_meta.loc.line };
      const vueType = n.__vueParentComponent?.type;
      if (vueType) return { name: vueType.name || vueType.__name || "Component", file: vueType.__file };
      const key = fiberKey(n, "__reactFiber$");
      if (key) for (let f = n[key]; f; f = f.return) if (typeof f.type === "function") return { name: f.type.displayName || f.type.name || "Component", file: f._debugSource && f._debugSource.fileName + ":" + f._debugSource.lineNumber };
    }
    return null;
  };
  const selector = (el) => {
    const parts = [];
    for (let n = el; n && n !== document.body && parts.length < 5; n = n.parentElement) {
      const d = describe(n);
      const same = n.parentElement ? [...n.parentElement.children].filter((x) => x.localName === n.localName) : [];
      parts.unshift(n.id || same.length < 2 ? d : d + ":nth-of-type(" + (same.indexOf(n) + 1) + ")");
      if (n.id) break;
    }
    return parts.join(" > ");
  };
  function pick() {
    picking?.stop();
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;outline:2px solid #3ddc84;background:rgba(61,220,132,.15);display:none";
      document.documentElement.append(box);
      let el = null;
      const move = (e) => {
        el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el) return;
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
      };
      const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
      const click = (e) => {
        block(e);
        const target = el || e.target;
        const cs = getComputedStyle(target);
        const r = target.getBoundingClientRect();
        const info = { selector: selector(target), component: component(target), text: label(target), html: cut(target.outerHTML, 3000), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, css: Object.fromEntries(["display", "position", "color", "background-color", "font", "margin", "padding", "border", "gap", "z-index", "overflow"].map((k) => [k, cs.getPropertyValue(k)])) };
        stop();
        resolve(info);
      };
      const esc = (e) => { if (e.key === "Escape") { block(e); stop(); resolve(null); } };
      const on = [["mousemove", move], ["pointerdown", block], ["mousedown", block], ["pointerup", block], ["mouseup", block], ["click", click], ["keydown", esc]];
      on.forEach(([t, f]) => window.addEventListener(t, f, true));
      const stop = () => { on.forEach(([t, f]) => window.removeEventListener(t, f, true)); box.remove(); picking = null; };
      picking = { stop: () => { stop(); resolve(null); } };
    });
  }

  // ---- Keep state: a reload (yours or the dev server's) comes back to the same point ----
  // The page itself carries its state over in sessionStorage; it is taken out before the app starts.
  const KEEP = "__orbitr_keep";
  let keep = null; // { paths } while on
  let carried = null; // state still to be put back
  let touchedAt = 0;
  for (const t of ["pointerdown", "keydown"]) window.addEventListener(t, (e) => { if (e.isTrusted) touchedAt = Date.now(); }, true);
  const note = (level, text) => send({ k: "log", level, args: [{ s: "Orbitr: " + text }] });
  const typed = () => [...document.querySelectorAll("input,textarea,select")].slice(0, 300).flatMap((el) => {
    if (el.type === "file" || el.type === "hidden") return [];
    const box = el.type === "checkbox" || el.type === "radio";
    if (box ? el.checked === el.defaultChecked : el.localName !== "select" && el.value === el.defaultValue) return [];
    return [{ at: selector(el), ...(box ? { checked: el.checked } : { value: el.value }) }];
  });
  const scrolled = () => [...document.querySelectorAll("*")].filter((e) => e.scrollTop > 0 || e.scrollLeft > 0).slice(0, 30).map((e) => ({ at: e === document.scrollingElement ? "" : selector(e), x: e.scrollLeft, y: e.scrollTop }));
  // The whole state as one graph: an object shared by a store and a screen is still shared afterwards.
  function pack() {
    const ids = new Map();
    const heap = [];
    const code = {}; // source of each model class (and its parents), until the page's own can be found
    const keepCode = (c) => { for (; typeof c === "function" && c.name && !nativeCode(c) && c !== Function.prototype; c = Object.getPrototypeOf(c)) { const n = c.name.replace(/^_/, ""); if (!(n in code)) code[n] = Function.prototype.toString.call(c); } };
    const enc = (v) => {
      if (v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
      if (typeof v === "number") return { n: String(v) };
      if (typeof v === "bigint") return { b: String(v) };
      if (typeof v !== "object") return { x: 1 };
      if (ids.has(v)) return { r: ids.get(v) };
      if (heap.length > 400000 || !(isPlain(v) || isModel(v))) return { x: 1 };
      const id = heap.push(null) - 1;
      ids.set(v, id);
      if (v instanceof Date) heap[id] = { d: v.getTime() };
      else if (Array.isArray(v)) heap[id] = { a: v.map(enc) };
      else if (v instanceof Map) heap[id] = { m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
      else if (v instanceof Set) heap[id] = { s: [...v].map(enc) };
      else { if (!isPlain(v)) keepCode(v.constructor); heap[id] = { o: Object.entries(v).filter(([, x]) => x !== undefined && typeof x !== "function").map(([k, x]) => [k, enc(x)]).filter(([, x]) => !(x && x.x)), ...(isPlain(v) ? {} : { c: className(v) }) }; }
      return { r: id };
    };
    return { enc, heap, code };
  }
  function unpack(heap) {
    const made = [];
    const models = []; // [object, class name] waiting for their class
    const dec = (v) => {
      if (v === null || typeof v !== "object") return v;
      if ("n" in v) return Number(v.n);
      if ("b" in v) return BigInt(v.b);
      if ("x" in v) return undefined;
      if (v.r in made) return made[v.r];
      const h = heap[v.r];
      if ("d" in h) return (made[v.r] = new Date(h.d));
      if (h.a) { const out = (made[v.r] = []); for (const x of h.a) out.push(dec(x)); return out; }
      if (h.m) { const out = (made[v.r] = new Map()); for (const [k, x] of h.m) out.set(dec(k), dec(x)); return out; }
      if (h.s) { const out = (made[v.r] = new Set()); for (const x of h.s) out.add(dec(x)); return out; }
      const out = (made[v.r] = {});
      for (const [k, x] of h.o) out[k] = dec(x);
      if (h.c) models.push([out, h.c]);
      return out;
    };
    return { dec, models };
  }
  // Model classes by name, so restored objects keep their methods.
  const classes = new Map();
  const learn = (c) => { if (typeof c === "function" && c.prototype && c.name) { const n = c.name.replace(/^_/, ""); if (!classes.has(n)) classes.set(n, c); } };
  const learnLibrary = (c) => { if (typeof c === "function" && c.prototype) library.add(c); };
  // Stand-ins built from the saved source, good for the first render.
  const standIns = new Map();
  function standIn(name, code) {
    if (!standIns.has(name)) {
      standIns.set(name, null);
      const known = (k) => classes.get(k.replace(/^_/, "")) ?? standIn(k.replace(/^_/, ""), code);
      const scope = new Proxy({}, { has: (_, k) => typeof k === "string" && !(k in window) && k.replace(/^_/, "") in code, get: (_, k) => (typeof k === "string" ? known(k) : undefined) });
      if (code[name]) standIns.set(name, guard(() => new Function("scope", "with (scope) { return (" + code[name] + "\n) }")(scope)) ?? null);
    }
    return standIns.get(name);
  }
  // Angular CLI keeps classes private to their chunk: a second copy of that chunk, with them exported, gives the
  // methods as they are in the code now. The entry chunk is never copied: it would start the app twice.
  async function copyClasses(names) {
    const urls = [...new Set(performance.getEntriesByType("resource").map((e) => e.name))].filter((u) => /^[^?]*\/chunk-[^/?]*\.js/.test(u) && u.startsWith(location.origin) && !/\/deps\//.test(u));
    await Promise.all(urls.map(async (u) => {
      const text = await (await pageFetch.call(window, u, { cache: "force-cache" })).text();
      const here = names.filter((n) => !classes.has(n) && new RegExp("^(?:var|let|const) " + n + " = class\\b", "m").test(text));
      if (!here.length) return;
      const absolute = text.replace(/((?:^|[\s}])from\s*|^import\s*|\bimport\()(["'])(\.{0,2}\/[^"']+)\2/gm, (_, a, q, path) => a + q + new URL(path, u).href + q);
      const blob = URL.createObjectURL(new Blob([absolute + "\nexport { " + here.map((n) => n + " as __orbitr_" + n).join(", ") + " };"], { type: "text/javascript" }));
      const m = await import(blob);
      URL.revokeObjectURL(blob);
      for (const n of here) if (!classes.has(n)) classes.set(n, m["__orbitr_" + n]);
    }));
  }
  async function learnClasses() {
    // webpack: its module registry.
    for (const k of Object.getOwnPropertyNames(window)) if (/^webpackChunk/.test(k)) guard(() => window[k].push([[Symbol()], {}, (r) => {
      for (const id of Object.keys(r.m)) {
        if (/main\.|polyfills/.test(id)) continue;
        if (/node_modules/.test(id) ? /angular|ionic|ngrx|ngxs|ngx/.test(id) : /\/src\//.test(id)) guard(() => Object.values(r(id)).forEach(/node_modules/.test(id) ? learnLibrary : learn));
      }
    }]));
    // ES modules (Angular CLI, Vite): asking again for a loaded one returns the same module, it doesn't run twice.
    if (!document.querySelector("script[type=module]")) return;
    const classic = new Set([...document.scripts].filter((x) => x.src && x.type !== "module").map((x) => x.src));
    const urls = [...new Set(performance.getEntriesByType("resource").map((e) => e.name))].filter((u) => u.startsWith(location.origin) && !classic.has(u) && !/\/src\/main\./.test(u));
    const isDep = (u) => /\/deps\/|\/node_modules\//.test(u);
    const each = (re, f) => urls.filter((u) => re.test(u) && isDep(u) === (f === learnLibrary)).map((u) => import(u).then((m) => Object.values(m).forEach(f), () => undefined));
    await Promise.all([...each(/\/deps\/[^?]*\.js|\/node_modules\/[^?]*\.m?js/, learnLibrary), ...each(/^[^?]*\/(chunk-[^/]*|main)\.js|\/src\/[^?]*\.(ts|tsx|js|jsx|mjs|vue)/, learn)]);
  }
  const dress = (c) => {
    for (const m of c.models) {
      const real = classes.get(m[1]) ?? (scriptNames.length ? lexical(m[1]) : null);
      const k = typeof real === "function" ? real : standIn(m[1], c.code);
      if (typeof k === "function" && Object.getPrototypeOf(m[0]) !== k.prototype) Object.setPrototypeOf(m[0], k.prototype);
      m[2] = k === real;
    }
  };

  const collect = () => ({
    url: location.href,
    scriptNames,
    ...(() => {
      const { enc, heap, code } = pack();
      return {
        heap,
        code,
        stores: stores(keep.paths).filter((s) => s.set && !s.hidden).flatMap((s) => {
          const same = guard(() => s.untouched?.());
          const value = guard(() => (s.whole ? s.whole() : s.get()));
          if (value === undefined || (same && same.length === Object.keys(value).length)) return [];
          return [{ id: s.id, same, state: s.whole ? Object.entries(value).map(([k, v]) => [k, enc(v)]).filter(([, v]) => !(v && v.x)) : enc(value) }];
        }),
      };
    })(),
    typed: guard(typed) ?? [],
    scrolled: guard(scrolled) ?? [],
  });
  window.addEventListener("pagehide", () => {
    if (!keep) return;
    // Still waiting to be put back (the build was broken, say): carry the same state again.
    const saved = guard(() => (carried ? carried.raw : J(collect())));
    if (!saved) return;
    try { sessionStorage.setItem(KEEP, saved); } catch { window.name = KEEP + saved; } // over the storage quota
  });
  const isEmpty = (v) => v === null || v === undefined || v === "" || v === 0 || v === false || (typeof v === "object" && !Object.keys(v).length);
  /** Gives one store its state back. False if it can't take it. */
  function give(s, target) {
    if (!target?.set) return false;
    let state = s.state;
    if (s.same) {
      // What the flow never touched belongs to the code: if you just changed it, your change wins.
      const now = target.get();
      state = Object.fromEntries(Object.entries(state).filter(([k, v]) => (k in now ? json(now[k]) !== json(v) && (!s.same.includes(k) || isEmpty(now[k])) : !s.same.includes(k))));
      if (!Object.keys(state).length) return true;
    } else if (json(guard(target.get)) === json(state)) return true;
    return guard(() => (target.set(state), true)) ?? false;
  }
  const refresh = () => { const root = document.querySelector("[ng-version]"); if (root) window.ng.applyChanges(window.ng.getComponent(root)); };
  function putBack(c, again) {
    dress(c);
    const live = new Map(stores(keep?.paths ?? []).map((s) => [s.id, s]));
    const isView = (s) => s.id.startsWith("Component:");
    const all = c.stores.filter((s) => again || !s.done);
    for (const s of [...all.filter((x) => !isView(x)), ...all.filter(isView)]) s.done = give(s, live.get(s.id)) || s.done;
    for (const i of c.typed.filter((x) => again || !x.done)) {
      const el = guard(() => document.querySelector(i.at));
      if (!el) continue;
      i.done = true;
      if ("checked" in i) { if (el.checked !== i.checked) el.click(); continue; }
      if (el.value === i.value) continue;
      // The native setter, so React notices the change too.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, i.value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    guard(refresh);
  }
  function resume(c) {
    const started = Date.now();
    let routed = 0;
    let where = "";
    let since = 0;
    let settled = 0;
    // Once the app's code is there: swap the stand-ins for the real thing.
    const adopt = async () => {
      await learnClasses().catch(() => undefined);
      await copyClasses([...new Set(c.models.map((m) => m[1]))]).catch(() => undefined);
      dress(c);
      guard(refresh);
    };
    if (c.models.length) { if (document.readyState === "complete") adopt(); else window.addEventListener("load", adopt); }
    onBirth = (v) => {
      const id = new RegExp("^(Service|SignalStore):" + className(v) + "(#|$)");
      const s = c.stores.find((x) => !x.done && id.test(x.id));
      const target = instance("Service", className(v), v);
      if (s && !c.done) s.done = give(s, target);
    };
    // As the page builds itself, not a moment later: screens then start with their data in place.
    let last = 0;
    const early = new MutationObserver(() => { hookInjectors(); if (Date.now() - last > 15) { last = Date.now(); guard(() => putBack(c)); } });
    early.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["ng-version"] });
    // Before the page's own "ready" handlers: this listener was here first.
    document.addEventListener("DOMContentLoaded", () => { if (!c.done) guard(() => putBack(c)); });
    const end = () => { early.disconnect(); c.done = true; carried = null; onBirth = bornNow; };
    const step = () => {
      const age = Date.now() - started;
      guard(() => putBack(c));
      const stores = c.stores.filter((s) => !s.done);
      const booted = c.stores.some((s) => s.done) || (!c.stores.length && document.readyState === "complete");
      // A guard may have sent us away before the session was back: go where we were.
      if (location.href !== where) { where = location.href; since = Date.now(); }
      if (booted && where !== c.url && routed < 3 && Date.now() - since > 400 && !touchedAt) {
        routed++;
        since = Date.now();
        history.pushState(null, "", c.url);
        dispatchEvent(new PopStateEvent("popstate", { state: null }));
      }
      const waiting = stores.length || c.typed.some((i) => !i.done) || location.href !== c.url;
      if (!waiting) settled ||= Date.now();
      // Once more after late requests, unless you are already using the page.
      if (settled ? Date.now() - settled > 700 : booted && age > 8000) {
        if (!touchedAt) guard(() => putBack(c, true));
        for (const p of c.scrolled) guard(() => (p.at ? document.querySelector(p.at) : document.scrollingElement).scrollTo(p.x, p.y));
        dress(c);
        end();
        const lost = stores.map((s) => s.id.replace(/^\w+:/, ""));
        const bare = [...new Set(c.models.filter((m) => !m[2]).map(([, name]) => name))];
        return note(lost.length ? "warn" : "info", "reloaded keeping the state" + (lost.length ? "; no longer in the page: " + cut(lost.join(", "), 200) : "") + (bare.length ? "; still with the methods they had before this reload: " + cut(bare.join(", "), 200) : ""));
      }
      if (!touchedAt || !settled) later(step, age < 3000 ? 60 : 500); else { dress(c); end(); }
    };
    step();
  }
  guard(() => {
    let raw = sessionStorage.getItem(KEEP);
    sessionStorage.removeItem(KEEP);
    if (window.name.startsWith(KEEP)) { raw = window.name.slice(KEEP.length); window.name = ""; }
    if (!raw) return;
    // Only a reload comes back; following a link to another page starts clean.
    if (performance.getEntriesByType("navigation")[0]?.type !== "reload") return;
    carried = JSON.parse(raw);
    const { dec, models } = unpack(carried.heap);
    for (const s of carried.stores) s.state = s.same ? Object.fromEntries(s.state.map(([k, v]) => [k, dec(v)])) : dec(s.state);
    Object.assign(carried, { raw, models, heap: null });
    scriptNames = carried.scriptNames;
    keep = { paths: [] };
    resume(carried);
  });
  // New services and components are looked at as they appear, to know the values they start with.
  let looking = 0;
  const bornNow = (v) => instance("Service", className(v), v);
  onBirth ??= bornNow;
  const watchNew = () => { if (keep) hookInjectors(); if (keep && !carried) looking ||= later(() => { looking = 0; guard(angular); }, 120); };
  guard(() => new MutationObserver(watchNew).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["ng-version"] }));

  // ---- Calls from Orbitr ----
  const methods = {
    state: (paths) => ({
      url: location.href, title: document.title, at: Date.now(), frameworks: frameworks(),
      local: dump(localStorage), session: dump(sessionStorage), cookies: cookies(),
      stores: stores(paths).map((s) => {
        const r = guard(() => toJson(s.get()));
        return { id: s.id, kind: s.kind, name: s.name, state: r?.value ?? null, restorable: !!s.set && !!r && r.value !== undefined && !(r.lossy && s.kind !== "Component" && s.kind !== "Service" && s.kind !== "SignalStore" && s.kind !== "Script") };
      }),
    }),
    restoreStorage: ({ local, session, cookies: saved }) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
      sessionStorage.clear();
      for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v);
      const now = cookies();
      for (const k of Object.keys(now)) if (!(k in saved)) document.cookie = k + "=; path=/; max-age=0";
      for (const [k, v] of Object.entries(saved)) if (now[k] !== v) document.cookie = k + "=" + v + "; path=/";
    },
    /** Applies store states; returns the ids that aren't in the page (yet) or refused. */
    restoreStores: ({ stores: saved, paths }) => {
      const live = new Map(stores(paths).map((s) => [s.id, s]));
      return saved.filter((s) => {
        const target = live.get(s.id);
        if (!target?.set) return true;
        try { target.set(revive(s.state)); return false; } catch { return true; }
      }).map((s) => s.id);
    },
    source: (url) => pageFetch.call(window, url).then((r) => (r.ok ? r.text() : Promise.reject(new Error("HTTP " + r.status)))),
    keep: ({ on, paths }) => { keep = on ? { paths } : null; if (on) watchNew(); else if (!carried?.asked) carried = null; },
    /** Everything needed to come back to this very point later on, with arrive(). */
    exact: (paths) => { const before = keep; keep = { paths }; try { return J({ ...collect(), asked: true }); } finally { keep = before; } },
    arrive: (raw) => {
      const { url } = JSON.parse(raw);
      keep = { paths: [] };
      carried = { raw };
      history.replaceState(null, "", url);
      later(() => location.reload(), 30);
    },
    info: () => ({ url: location.href, title: document.title, frameworks: frameworks(), viewport: innerWidth + "×" + innerHeight, dpr: devicePixelRatio, agent: navigator.userAgent, ready: document.readyState }),
    pick,
    stopPick: () => picking?.stop(),
  };
  const answer = (id, run) => {
    Promise.resolve().then(run).then(
      (v) => send({ k: "res", id, ok: true, v: v === undefined ? null : v }, true),
      (e) => send({ k: "res", id, ok: false, err: String(e?.message || e) }, true),
    );
  };
  Object.defineProperty(window, "__orbitr", {
    value: Object.freeze({
      call: (id, method, a) => answer(id, () => methods[method](a)),
      /** Console prompt: the result comes back both readable and as JSON. */
      repl: (id, run) => answer(id, async () => arg(await run())),
    }),
    enumerable: false,
  });

  send({ k: "doc", url: location.href }, true);
  const ready = () => { page(); later(() => send({ k: "ready", url: location.href, title: document.title, frameworks: guard(frameworks) ?? [] }, true), 150); };
  if (document.readyState === "complete") ready();
  else window.addEventListener("load", ready);
  window.addEventListener("load", () => later(() => { readScripts().catch(() => undefined); learnClasses().catch(() => undefined); }, 50));
})();
