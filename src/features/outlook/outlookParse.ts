/** Pure Outlook helpers (testable): Graph events/messages → UI models, join links, queries. */

export interface OutlookEvent {
  id: string;
  subject: string;
  /** Epoch ms (Graph returns times in the local time zone we ask for). */
  start: number;
  end: number;
  allDay: boolean;
  cancelled: boolean;
  showAs: string;
  location: string;
  organizer: string;
  attendees: string[];
  joinUrl: string;
  provider: "Teams" | "Meet" | "Zoom" | "Webex" | "";
  body: string;
  webLink: string;
}

export interface OutlookMessage {
  id: string;
  subject: string;
  from: string;
  fromAddress: string;
  received: number;
  preview: string;
  unread: boolean;
  hasAttachments: boolean;
  important: boolean;
  body: string;
  webLink: string;
}

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const LINKS: [OutlookEvent["provider"], RegExp][] = [
  ["Teams", /https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s"'<>)]+/i],
  ["Meet", /https:\/\/meet\.google\.com\/[a-z0-9-]+/i],
  ["Zoom", /https:\/\/[\w.-]*zoom\.us\/(?:j|my|w)\/[^\s"'<>)]+/i],
  ["Webex", /https:\/\/[\w.-]*webex\.com\/[^\s"'<>)]+/i],
];

function findLink(...texts: (string | undefined)[]): { url: string; provider: OutlookEvent["provider"] } {
  for (const t of texts) {
    if (!t) continue;
    for (const [provider, re] of LINKS) {
      const m = re.exec(t);
      if (m) return { url: m[0], provider };
    }
  }
  return { url: "", provider: "" };
}

/** Graph's "2026-12-01T09:00:00.0000000" (already in local time) → epoch ms. */
const local = (s?: string) => (s ? new Date(s.slice(0, 19)).getTime() : 0);

export function parseEvent(e: Raw): OutlookEvent {
  const online = e.onlineMeeting?.joinUrl as string | undefined;
  const found = online ? { url: online, provider: findLink(online).provider || ("Teams" as const) } : findLink(e.location?.displayName, e.body?.content);
  return {
    id: e.id,
    subject: e.subject || "(no title)",
    start: local(e.start?.dateTime),
    end: local(e.end?.dateTime),
    allDay: !!e.isAllDay,
    cancelled: !!e.isCancelled,
    showAs: e.showAs ?? "",
    location: e.location?.displayName ?? "",
    organizer: e.organizer?.emailAddress?.name ?? "",
    attendees: (e.attendees ?? []).map((a: Raw) => a.emailAddress?.name ?? a.emailAddress?.address ?? "").filter(Boolean),
    joinUrl: found.url,
    provider: found.provider,
    body: (e.body?.content ?? "").trim(),
    webLink: e.webLink ?? "",
  };
}

/** You can join from 10 minutes before until it ends (only when there's a link). */
export const joinable = (e: OutlookEvent, now = Date.now()) => !!e.joinUrl && !e.cancelled && now >= e.start - 10 * 60_000 && now < e.end;

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function groupByDay(events: OutlookEvent[]): { day: string; events: OutlookEvent[] }[] {
  const days = new Map<string, OutlookEvent[]>();
  for (const e of [...events].sort((a, b) => a.start - b.start)) days.set(dayKey(e.start), [...(days.get(dayKey(e.start)) ?? []), e]);
  return [...days].map(([day, list]) => ({ day, events: list }));
}

export function parseMessage(m: Raw): OutlookMessage {
  return {
    id: m.id,
    subject: m.subject || "(no subject)",
    from: m.from?.emailAddress?.name ?? m.from?.emailAddress?.address ?? "",
    fromAddress: m.from?.emailAddress?.address ?? "",
    received: Date.parse(m.receivedDateTime ?? "") || 0,
    preview: m.bodyPreview ?? "",
    unread: m.isRead === false,
    hasAttachments: !!m.hasAttachments,
    important: m.importance === "high",
    body: (m.body?.content ?? "").trim(),
    webLink: m.webLink ?? "",
  };
}

export type MailFilter = "all" | "unread" | "attachments" | "important";
const FILTERS: Record<MailFilter, string> = { all: "", unread: "isRead eq false", attachments: "hasAttachments eq true", important: "importance eq 'high'" };
const LIST_SELECT = "$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,importance,webLink";

/** Graph path for a mail list. A search spans all folders (Graph doesn't sort searches). */
export function mailPath({ folder, filter, search }: { folder: string; filter: MailFilter; search?: string }): string {
  const q = search?.replace(/"/g, "").trim();
  if (q) return `me/messages?${LIST_SELECT}&$search=${encodeURIComponent(`"${q}"`)}&$top=50`;
  const f = FILTERS[filter] ? `&$filter=${encodeURIComponent(FILTERS[filter])}` : "";
  return `me/mailFolders/${encodeURIComponent(folder)}/messages?${LIST_SELECT}${f}&$orderby=${encodeURIComponent("receivedDateTime desc")}&$top=50`;
}

const isoLocal = (d: Date) => `${dayKey(d.getTime())}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`;

/** Graph path for the meetings from `from` for `days` days. */
export function calendarPath(from: Date, days: number): string {
  const to = new Date(from);
  to.setDate(to.getDate() + days);
  return `me/calendarView?startDateTime=${isoLocal(from)}&endDateTime=${isoLocal(to)}&$top=200&$orderby=start/dateTime&$select=id,subject,start,end,isAllDay,isCancelled,showAs,location,organizer,attendees,onlineMeeting,body,webLink`;
}

/** A mail as Markdown for an agent. */
export const messageToMarkdown = (m: OutlookMessage) =>
  `# ${m.subject}\nFrom: ${m.from}${m.fromAddress ? ` <${m.fromAddress}>` : ""}\nDate: ${new Date(m.received).toLocaleString()}\n\n${m.body || m.preview}\n`;
