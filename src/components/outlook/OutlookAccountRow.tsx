import { LogOut } from "lucide-react";
import { openOutlook, signOut, useOutlook } from "../../features/outlook/outlook";
import { confirmDialog } from "../ui/ConfirmDialog";
import { OutlookLogo } from "./OutlookLogo";

/** Settings → Outlook: who you're signed in as, and sign out (removes the Keychain session). */
export function OutlookAccountRow() {
  const me = useOutlook((s) => s.me);
  const out = async () => {
    if (await confirmDialog({ title: "Sign out of Outlook", message: `Sign out ${me!.email}? The session is removed from your Keychain.`, okLabel: "Sign out" })) void signOut();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <div className="flex min-w-[12rem] flex-1 items-center gap-3">
        <span className="grid size-8 place-items-center rounded-lg bg-bg ring-1 ring-line-soft"><OutlookLogo size={17} /></span>
        <div>
          <div className="text-[13px] text-fg">{me ? me.name : "Not connected"}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{me ? me.email : "Sign in with Microsoft to see your meetings and mail."}</div>
        </div>
      </div>
      {me ? (
        <button onClick={() => void out()} className="flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] text-error ring-1 ring-error/40 hover:bg-error/10">
          <LogOut size={13} /> Sign out
        </button>
      ) : (
        <button onClick={openOutlook} className="h-8 rounded-md bg-fg px-3 text-[12px] font-medium text-bg hover:bg-fg/85">Connect Outlook</button>
      )}
    </div>
  );
}
