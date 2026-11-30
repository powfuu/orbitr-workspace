import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { isTauri } from "../../lib/platform";
import { calendarPath, mailPath, parseEvent, parseMessage, type MailFilter, type OutlookEvent, type OutlookMessage } from "./outlookParse";

/** Microsoft 365 through Graph: sign-in in the browser, calendar (with join links) and mail, read-only. */

interface State {
  me: { name: string; email: string } | null;
  events: OutlookEvent[];
  eventsAt: number;
  eventsError: string | null;
}

export const useOutlook = create<State>()(
  persist((): State => ({ me: null, events: [], eventsAt: 0, eventsError: null }), {
    ...persistOptions,
    name: "orbitr.outlook",
    partialize: (s) => ({ me: s.me }),
  }),
);

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const get = async <T,>(path: string) => JSON.parse(await invoke<string>("outlook_get", { path, tz: tz() })) as T;

export const isAuthError = (e: unknown) => /not signed in|session expired|sign in again/i.test(String(e));

/** Opens Microsoft's sign-in in the browser; resolves when you're back and signed in. */
export async function signIn() {
  await invoke("outlook_login");
  const me = await get<{ displayName: string; mail?: string; userPrincipalName?: string }>("me");
  useOutlook.setState({ me: { name: me.displayName, email: me.mail ?? me.userPrincipalName ?? "" } });
  void refreshCalendar();
}

export async function signOut() {
  await invoke("outlook_logout");
  useOutlook.setState({ me: null, events: [], eventsAt: 0, eventsError: null });
}

/** Whether the Keychain still has a session (it can be removed outside the app). */
export const stillSignedIn = () => (useOutlook.getState().me ? invoke<boolean>("outlook_signed_in") : Promise.resolve(false));

/** Today and the next 6 days. */
export async function refreshCalendar() {
  if (!useOutlook.getState().me || !isTauri) return;
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const r = await get<{ value: Record<string, unknown>[] }>(calendarPath(today, 7));
    useOutlook.setState({ events: r.value.map(parseEvent).filter((e) => !e.cancelled), eventsAt: Date.now(), eventsError: null });
  } catch (e) {
    useOutlook.setState({ eventsError: String(e) });
    if (isAuthError(e)) useOutlook.setState({ me: null });
  }
}

export async function loadMail(q: { folder: string; filter: MailFilter; search?: string }): Promise<OutlookMessage[]> {
  const r = await get<{ value: Record<string, unknown>[] }>(mailPath(q));
  return r.value.map(parseMessage);
}

export async function loadMessage(id: string): Promise<OutlookMessage> {
  return parseMessage(await get(`me/messages/${encodeURIComponent(id)}?$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,importance,webLink,body`));
}

export interface Folder {
  id: string;
  name: string;
  unread: number;
}
export async function loadFolders(): Promise<Folder[]> {
  const r = await get<{ value: { id: string; displayName: string; unreadItemCount: number }[] }>("me/mailFolders?$top=50");
  return r.value.map((f) => ({ id: f.id, name: f.displayName, unread: f.unreadItemCount }));
}

/** Opens the Outlook tab. */
export function openOutlook() {
  void import("../../stores/tabStore").then(({ useTabs }) => useTabs.getState().open({ type: "outlook" }));
}

/** Refreshes the calendar every 2 minutes and when the window comes back. Call once at startup. */
export function startOutlookPolling() {
  if (!isTauri) return;
  void refreshCalendar();
  window.setInterval(() => void refreshCalendar(), 2 * 60_000);
  window.addEventListener("focus", () => {
    if (Date.now() - useOutlook.getState().eventsAt > 60_000) void refreshCalendar();
  });
}
