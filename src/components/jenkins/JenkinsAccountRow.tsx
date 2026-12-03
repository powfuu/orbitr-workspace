import { LogOut } from "lucide-react";
import { disconnect, openJenkins, useJenkins } from "../../features/jenkins/jenkins";
import { confirmDialog } from "../ui/ConfirmDialog";
import { JenkinsIcon, VpnBadge } from "./JenkinsBits";

/** Settings → Jenkins: who you're signed in as, where, and sign out (removes the Keychain token). */
export function JenkinsAccountRow() {
  const { me, url } = useJenkins();
  const signOut = async () => {
    if (await confirmDialog({ title: "Disconnect Jenkins", message: `Sign out ${me!} from ${url}? The API token is removed from your Keychain.`, okLabel: "Disconnect" })) void disconnect();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <div className="flex min-w-[12rem] flex-1 items-center gap-3">
        <span className="grid size-8 place-items-center rounded-lg bg-bg ring-1 ring-line-soft"><JenkinsIcon size={15} className="text-fg" /></span>
        <div>
          <div className="flex items-center gap-2 text-[13px] text-fg">{me ?? "Not connected"} <VpnBadge /></div>
          <div className="mt-0.5 text-[11.5px] text-muted">{me ? url : "Connect your Jenkins to deploy branches and follow builds."}</div>
        </div>
      </div>
      {me ? (
        <button onClick={() => void signOut()} className="flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] text-error ring-1 ring-error/40 hover:bg-error/10">
          <LogOut size={13} /> Disconnect
        </button>
      ) : (
        <button onClick={() => openJenkins()} className="h-8 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85">Connect Jenkins</button>
      )}
    </div>
  );
}
