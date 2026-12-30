import { failed, type NetEntry, type PageLog, type Problem } from "./model.ts";

/** A likely cause in plain words, from the message itself and what happened just before it. Pure. */
export function diagnose(p: Problem, log: PageLog): string | null {
  const t = p.title;
  if (p.net) return network(p.net);
  for (const [re, hint] of RULES) if (re.test(t)) return hint;
  if (/undefined|null|not an object|is not (iterable|a function)/i.test(t)) {
    // Classic chain: a request fails, then the code reads its missing data.
    const before = log.net.filter((n) => failed(n) && n.t + (n.ms ?? 0) <= p.first && p.first - (n.t + (n.ms ?? 0)) < 3000).at(-1);
    if (before) return `${before.method} ${path(before.url)} failed (${before.status || "no response"}) right before this: the code probably reads data that never arrived. Handle that error and guard the empty value.`;
    const pending = log.net.find((n) => n.t <= p.first && (n.status === undefined || n.t + (n.ms ?? 0) > p.first) && (n.type === "fetch" || n.type === "xhr"));
    if (pending) return `${pending.method} ${path(pending.url)} was still loading: the value is read before its data arrives. Add a loading state or optional access.`;
    return "A value is empty when it's read. Check where it is set, and its initial state.";
  }
  return null;
}

const path = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

const RULES: [RegExp, string][] = [
  [/NG0?100|ExpressionChangedAfterItHasBeenChecked/, "Angular: a value changed while the view was being checked. Move the update out of the template or lifecycle hook, or use a signal."],
  [/NG0?20[01]|NullInjectorError|No provider for/, "Angular: a dependency has no provider. Provide it (providedIn: 'root', the route or the component), or import what declares it."],
  [/NG0?30[34]|is not a known (element|property)|Can't bind to/, "Angular: a component, directive or pipe used in the template isn't in this component's imports."],
  [/NG0?50\d|hydrat|did not match|server rendered HTML/i, "The server's HTML and the first client render differ. Look for dates, random values, or window / localStorage used while rendering."],
  [/Maximum update depth|Too many re-renders/, "React: a state update runs on every render. Check effect dependencies and handlers called instead of passed."],
  [/Invalid hook call|Rendered (more|fewer) hooks/, "React: hooks called conditionally or outside a component, or two copies of React."],
  [/Maximum call stack|too much recursion/i, "Endless recursion: a function, getter, watcher or effect triggers itself."],
  [/ChunkLoadError|dynamically imported module|Importing a module script failed|Loading chunk/i, "A lazy bundle couldn't load. Usually a new build replaced the files: reload, and handle that error in the router."],
  [/Content Security Policy/, "The page's CSP blocks it. Add the source to that directive or stop using it."],
  [/JSON\b.*(Parse|position|token)|Unexpected token '?</i, "The response isn't JSON, often an HTML error page or index.html returned for a wrong API path. Check the URL and the dev proxy."],
  [/Access-Control-Allow-Origin|CORS|cross-origin/i, "CORS: the server doesn't allow this origin. Allow it there, or go through the dev server's proxy."],
  [/QuotaExceeded/i, "Browser storage is full. Store less, or use IndexedDB."],
  [/WebSocket/i, "The socket didn't open or was cut: check that the server is up and the ws:// or wss:// address."],
];

export function network(n: NetEntry): string {
  const s = n.status ?? 0;
  if (!s) return "No response: the server is down, the address is wrong, or CORS blocked it.";
  if (s === 400 || s === 422) return "The server rejected the data. Compare the request body with what the API expects.";
  if (s === 401) return "Not signed in, or the token expired. Check that the Authorization header or session cookie is sent.";
  if (s === 403) return "Signed in but not allowed: missing role, or a CSRF token.";
  if (s === 404) return "Nothing at this address: wrong path, missing dev proxy, or the resource doesn't exist.";
  if (s === 405) return "The route exists but not for this method.";
  if (s === 409) return "Conflict with the current data: a duplicate, or an outdated version.";
  if (s === 413) return "The body is larger than the server accepts.";
  if (s === 429) return "Too many requests. Look for a loop or missing debounce.";
  if (s === 502 || s === 503 || s === 504) return "The proxy answers but the API behind it is down or slow.";
  if (s >= 500) return "The server failed. Its response and logs hold the cause; the page should also handle this case.";
  return "The request failed.";
}
