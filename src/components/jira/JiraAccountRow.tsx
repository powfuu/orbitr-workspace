import { LogOut } from "lucide-react";
import { JiraLogo } from "./JiraLogo";
import { disconnect, openJira, useJira } from "../../features/jira/jira";
import { confirmDialog } from "../ui/ConfirmDialog";

/** Settings → Jira: who you're signed in as, and sign out (removes the Keychain token). */
export function JiraAccountRow() {
  const { me, site } = useJira();
  const signOut = async () => {
    if (await confirmDialog({ title: "Disconnect Jira", message: `Sign out ${me!.name} from ${site}? The API token is removed from your Keychain.`, okLabel: "Disconnect" })) void disconnect();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <div className="flex min-w-[12rem] flex-1 items-center gap-3">
        <span className="grid size-8 place-items-center rounded-lg bg-bg ring-1 ring-line-soft"><JiraLogo size={16} /></span>
        <div>
          <div className="text-[13px] text-fg">{me ? me.name : "Not connected"}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{me ? site : "Connect to see your issues, mentions and comments."}</div>
        </div>
      </div>
      {me ? (
        <button onClick={() => void signOut()} className="flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] text-error ring-1 ring-error/40 hover:bg-error/10">
          <LogOut size={13} /> Disconnect
        </button>
      ) : (
        <button onClick={() => openJira()} className="h-8 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85">Connect Jira</button>
      )}
    </div>
  );
}
