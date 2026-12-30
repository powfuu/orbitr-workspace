import { FileCode2, ListVideo, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { diagnose } from "../../features/web/diagnose";
import { problems, type Problem } from "../../features/web/model";
import { fixWithAgent, locate, pickPiece, type Place } from "../../features/web/webActions";
import { NO_LIVE, useWebLive } from "../../features/web/webStore";
import { openInEditor } from "../../features/editors/openInEditor";
import type { ID } from "../../types";
import { smallButton } from "../jira/JiraBits";
import { SendMenu } from "./SendMenu";

/** The debugger's view: errors and failed requests grouped, with their source line and a likely cause. */
export function ProblemsPanel({ id, projectId }: { id: ID; projectId?: ID }) {
  const log = useWebLive((s) => (s.byId[id] ?? NO_LIVE).log);
  const list = useMemo(() => problems(log), [log]);
  if (!list.length) return <div className="p-4 text-[12px] text-faint">No errors or failed requests. Use the app: anything that breaks shows up here, explained.</div>;
  return (
    <div className="h-full overflow-y-auto">
      {list.slice(0, 80).map((p) => <Item key={p.key} id={id} p={p} hint={diagnose(p, log)} projectId={projectId} />)}
    </div>
  );
}

function Item({ id, p, hint, projectId }: { id: ID; p: Problem; hint: string | null; projectId?: ID }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    void locate(id, p).then((x) => on && setPlace(x), () => undefined);
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, p.key]);
  return (
    <div className="flex gap-3 border-b border-line-soft px-4 py-2.5">
      <span className="w-3 shrink-0 text-center font-semibold text-error">✗</span>
      <div className="min-w-0 flex-1">
        <div className="selectable font-mono text-[12px] text-fg [overflow-wrap:anywhere]">
          {p.title.slice(0, 400)}
          {p.count > 1 && <span className="ml-2 rounded-full bg-error/15 px-1.5 text-[10px] text-error">×{p.count}</span>}
        </div>
        {hint && <div className="mt-1 max-w-prose text-[11.5px] leading-relaxed text-muted">{hint}</div>}
        {place && (
          <button
            onClick={() => void openInEditor({ projectId, file: place.path, line: place.line })}
            disabled={!projectId}
            title={projectId ? "Open in Vim" : "Link this page to a project to open its files"}
            className="mt-1 flex max-w-full items-center gap-1 font-mono text-[11px] text-fg-2 underline-offset-2 enabled:hover:underline"
          >
            <FileCode2 size={11} className="shrink-0" /> <span className="truncate">{place.path}:{place.line}</span>
          </button>
        )}
      </div>
      <button onClick={() => pickPiece(id, p)} title="Choose the piece of the session that led here, to copy or send it" className={smallButton + " shrink-0 self-start"}><ListVideo size={12} /> session</button>
      <SendMenu
        label={busy ? "sending…" : "fix"}
        icon={Wrench}
        disabled={busy}
        projectId={projectId}
        title="Send this problem, with its screenshot, console, network and stores, to an agent"
        className={smallButton + " shrink-0 self-start"}
        onPick={(agent) => { setBusy(true); void fixWithAgent(id, p, agent).finally(() => setBusy(false)); }}
      />
    </div>
  );
}
