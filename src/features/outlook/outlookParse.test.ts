import assert from "node:assert";
import { test } from "node:test";
import { calendarPath, groupByDay, joinable, mailPath, parseEvent, parseMessage } from "./outlookParse.ts";

const EV = {
  id: "e1",
  subject: "Daily",
  start: { dateTime: "2026-12-01T09:00:00.0000000" },
  end: { dateTime: "2026-12-01T09:15:00.0000000" },
  isAllDay: false,
  isCancelled: false,
  showAs: "busy",
  location: { displayName: "Microsoft Teams Meeting" },
  organizer: { emailAddress: { name: "Ana", address: "ana@x.com" } },
  attendees: [{ emailAddress: { name: "Bob" } }, { emailAddress: { name: "Eve" } }],
  onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/abc" },
  body: { content: "Agenda" },
  webLink: "https://outlook.office.com/x",
};

// outlook-AC-2
test("reads a meeting with its join link and provider", () => {
  const e = parseEvent(EV);
  assert.equal(e.subject, "Daily");
  assert.equal(e.joinUrl, "https://teams.microsoft.com/l/meetup-join/abc");
  assert.equal(e.provider, "Teams");
  assert.equal(e.start, new Date("2026-12-01T09:00:00").getTime());
  assert.deepEqual(e.attendees, ["Bob", "Eve"]);
  assert.equal(e.organizer, "Ana");
});

// outlook-AC-2
test("finds Meet / Zoom links in the location or body when there's no online meeting", () => {
  const meet = parseEvent({ ...EV, onlineMeeting: null, location: { displayName: "https://meet.google.com/abc-defg-hij" } });
  assert.equal(meet.provider, "Meet");
  assert.equal(meet.joinUrl, "https://meet.google.com/abc-defg-hij");
  const zoom = parseEvent({ ...EV, onlineMeeting: null, location: {}, body: { content: "Join: https://acme.zoom.us/j/123456?pwd=x then" } });
  assert.equal(zoom.provider, "Zoom");
  assert.equal(zoom.joinUrl, "https://acme.zoom.us/j/123456?pwd=x");
  assert.equal(parseEvent({ ...EV, onlineMeeting: null, location: {}, body: { content: "in room 3" } }).joinUrl, "");
});

// outlook-AC-3
test("join opens 10 minutes before and closes at the end", () => {
  const e = parseEvent(EV);
  assert.equal(joinable(e, e.start - 11 * 60_000), false);
  assert.equal(joinable(e, e.start - 9 * 60_000), true);
  assert.equal(joinable(e, e.end - 1), true);
  assert.equal(joinable(e, e.end + 1), false);
  assert.equal(joinable(parseEvent({ ...EV, onlineMeeting: null, location: {}, body: {} }), e.start), false);
});

// outlook-AC-3
test("groups meetings by day in order", () => {
  const a = parseEvent({ ...EV, id: "a", start: { dateTime: "2026-12-02T10:00:00" }, end: { dateTime: "2026-12-02T11:00:00" } });
  const b = parseEvent({ ...EV, id: "b" });
  const c = parseEvent({ ...EV, id: "c", start: { dateTime: "2026-12-01T08:00:00" }, end: { dateTime: "2026-12-01T08:30:00" } });
  assert.deepEqual(groupByDay([a, b, c]).map((d) => [d.day, d.events.map((e) => e.id)]), [["2026-12-01", ["c", "b"]], ["2026-12-02", ["a"]]]);
});

// outlook-AC-4
test("reads a mail message", () => {
  const m = parseMessage({ id: "m1", subject: "Hi", from: { emailAddress: { name: "Ana", address: "ana@x.com" } }, receivedDateTime: "2026-12-01T08:00:00Z", bodyPreview: "Hello there", isRead: false, hasAttachments: true, importance: "high", body: { content: "Hello there, full" }, webLink: "https://o/x" });
  assert.equal(m.from, "Ana");
  assert.equal(m.fromAddress, "ana@x.com");
  assert.equal(m.unread, true);
  assert.equal(m.important, true);
  assert.equal(m.received, Date.parse("2026-12-01T08:00:00Z"));
});

// outlook-AC-4
test("builds mail queries: folder, filters and search", () => {
  const sel = "$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,importance,webLink";
  assert.equal(mailPath({ folder: "inbox", filter: "all" }), `me/mailFolders/inbox/messages?${sel}&$orderby=receivedDateTime%20desc&$top=50`);
  assert.equal(mailPath({ folder: "inbox", filter: "unread" }), `me/mailFolders/inbox/messages?${sel}&$filter=isRead%20eq%20false&$orderby=receivedDateTime%20desc&$top=50`);
  assert.equal(mailPath({ folder: "inbox", filter: "attachments" }), `me/mailFolders/inbox/messages?${sel}&$filter=hasAttachments%20eq%20true&$orderby=receivedDateTime%20desc&$top=50`);
  assert.equal(mailPath({ folder: "inbox", filter: "important" }), `me/mailFolders/inbox/messages?${sel}&$filter=importance%20eq%20'high'&$orderby=receivedDateTime%20desc&$top=50`);
  // Search covers every folder; Graph doesn't allow $orderby with $search.
  assert.equal(mailPath({ folder: "inbox", filter: "all", search: 'budget "Q4"' }), `me/messages?${sel}&$search=%22budget%20Q4%22&$top=50`);
});

// outlook-AC-3
test("asks the calendar for a date range", () => {
  assert.equal(
    calendarPath(new Date("2026-12-01T00:00:00"), 7),
    "me/calendarView?startDateTime=2026-12-01T00:00:00&endDateTime=2026-12-08T00:00:00&$top=200&$orderby=start/dateTime&$select=id,subject,start,end,isAllDay,isCancelled,showAs,location,organizer,attendees,onlineMeeting,body,webLink",
  );
});
