import { Camera, Database, FolderSearch, Trash2, Video } from "lucide-react";
import { useEffect, useMemo } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { bytes, clock } from "../../features/web/model";
import { sendToAgent } from "../../features/web/webActions";
import { refreshCaptures, useWebLive } from "../../features/web/webStore";
import { captures, type CaptureMeta } from "../../services/web";
import { timeAgo } from "../../lib/time";
import type { ID } from "../../types";
import { confirmDialog } from "../ui/ConfirmDialog";
import { GitButton } from "../git/ui";
import { SendMenu } from "./SendMenu";

const ICON = { recording: Video, shot: Camera, state: Database };

export const LOOK = "Look at this capture of the app.";

/** Recordings, screenshots and states, each with the console, network and stores of its moment. */
export function CapturesPanel({ projectId }: { projectId?: ID }) {
  const items = useWebLive((s) => s.items);
  useEffect(() => void refreshCaptures(), []);
  const shown = useMemo(() => (projectId ? items.filter((i) => i.projectId === projectId) : items), [items, projectId]);
  if (!shown.length) return <div className="p-4 text-[12px] text-faint">Record the page or take a screenshot: each one is kept here with its console, network and stores, ready to send to an agent.</div>;
  return <div className="h-full overflow-y-auto">{shown.map((i) => <Row key={i.id} i={i} projectId={projectId} />)}</div>;
}

async function remove(i: CaptureMeta) {
  if (!(await confirmDialog({ title: "Delete capture", message: `"${i.title}" and its files are deleted for good. Copies already sent to an agent stay in the project's .orbitr folder.`, okLabel: "Delete" }))) return;
  await captures.remove(i.id).catch(() => undefined);
  await refreshCaptures();
}

function Row({ i, projectId }: { i: CaptureMeta; projectId?: ID }) {
  const Icon = ICON[i.kind] ?? Camera;
  const facts = [timeAgo(i.at), i.seconds && clock(i.seconds * 1000), i.bytes && bytes(i.bytes), `${i.requests ?? 0} requests`].filter(Boolean).join(" · ");
  return (
    <div className="group flex items-center gap-3 border-b border-line-soft px-4 py-2 hover:bg-surface/40">
      <Icon size={14} className="shrink-0 text-muted" />
      <button className="min-w-0 flex-1 text-left" onClick={() => useWebLive.setState({ viewing: i.id })}>
        <div className="truncate text-[12px] text-fg">{i.title}</div>
        <div className="truncate text-[10.5px] text-faint">{facts}{i.problems ? <span className="text-error"> · {i.problems} problem{i.problems === 1 ? "" : "s"}</span> : null}</div>
      </button>
      <SendMenu label="send" projectId={projectId ?? i.projectId} onPick={(a) => void sendToAgent(i.id, a, LOOK, false)} title="Give it to an agent; you finish the message" />
      <GitButton title="Show the files" onClick={() => void captures.path(i.id).then(revealItemInDir)}><FolderSearch size={11} /></GitButton>
      <GitButton danger title="Delete" onClick={() => void remove(i)}><Trash2 size={11} /></GitButton>
    </div>
  );
}
