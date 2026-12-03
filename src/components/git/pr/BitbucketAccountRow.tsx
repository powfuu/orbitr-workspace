import { LogOut } from "lucide-react";
import { disconnect, useBitbucket } from "../../../features/bitbucket/bitbucket";
import { confirmDialog } from "../../ui/ConfirmDialog";
import { Avatar, BitbucketLogo } from "./PrBits";

/** Settings → Bitbucket: who you're signed in as, and sign out (removes the Keychain token). */
export function BitbucketAccountRow() {
  const { me, email } = useBitbucket();
  const signOut = async () => {
    if (await confirmDialog({ title: "Disconnect Bitbucket", message: `Sign out ${me!.name}? The API token is removed from your Keychain.`, okLabel: "Disconnect" })) void disconnect();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <div className="flex min-w-[12rem] flex-1 items-center gap-3">
        <span className="grid size-8 place-items-center rounded-lg bg-bg ring-1 ring-line-soft">{me ? <Avatar user={me} size={22} /> : <BitbucketLogo size={16} />}</span>
        <div>
          <div className="text-[13px] text-fg">{me ? me.name : "Not connected"}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{me ? email : "Connect from any project's Git → pull requests tab."}</div>
        </div>
      </div>
      {me && (
        <button onClick={() => void signOut()} className="flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] text-error ring-1 ring-error/40 hover:bg-error/10">
          <LogOut size={13} /> Disconnect
        </button>
      )}
    </div>
  );
}
