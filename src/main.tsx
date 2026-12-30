import { useFolders } from "./features/sidebar/folderStore";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { useLayout } from "./stores/layoutStore";
import { useWorkspaces } from "./stores/workspaceStore";
import { useTabs } from "./stores/tabStore";
import { useHistory } from "./stores/historyStore";
import { useSessions } from "./stores/sessionStore";
import { useSettings } from "./stores/settingsStore";
import { useEventLog } from "./features/timeline/eventLog";
import { useSnippets } from "./features/snippets/snippetStore";
import { restoreSessions } from "./features/sessions/restore";
import { initFonts } from "./features/terminals/fonts";
import { initTheme } from "./features/theme/applyTheme";
import { startJiraPolling, useJira } from "./features/jira/jira";
import { startVpnWatch, useJenkins } from "./features/jenkins/jenkins";
import { useBitbucket } from "./features/bitbucket/bitbucket";
import { useBbBrowse } from "./features/bitbucket/bitbucketBrowse";
import { startWeb, useWebPages } from "./features/web/webStore";
import { flushPendingWrites } from "./services/persistence";
import "@xterm/xterm/css/xterm.css";
import "./styles/index.css";

// Load persisted state before the first render so the UI never flashes defaults.
await Promise.all([useLayout, useWorkspaces, useTabs, useHistory, useSessions, useSettings, useEventLog, useSnippets, useFolders, useJira, useJenkins, useBitbucket, useBbBrowse, useWebPages].map((s) => s.persist.rehydrate()));
initTheme();
// Tabs saved by an older version can point at things that no longer exist (removed integrations).
const TAB_TYPES = new Set(["home", "workspace", "project", "agent", "settings", "integrations", "news", "git", "jira", "jenkins", "bitbucket", "web"]);
useTabs.getState().closeWhere((t) => !TAB_TYPES.has(t.type) || (t.type === "web" && !useWebPages.getState().pages.some((p) => p.id === t.id)));
window.addEventListener("beforeunload", () => void flushPendingWrites());
// macOS WebKit adds its own autocorrect / inline-prediction bubbles ("Jorge ×") to text fields.
// They don't belong in a dev tool: switch them off on every input and textarea as it gets focus.
document.addEventListener(
  "focusin",
  (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.dataset.noSuggest) return;
    el.dataset.noSuggest = "1";
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("writingsuggestions", "false");
    el.spellcheck = false;
    if (!el.getAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
  },
  true,
);
void initFonts(useSettings.getState().terminalFont);
void restoreSessions();
startJiraPolling();
startVpnWatch();
startWeb();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// No WebView "Reload / Inspect" menu on right-click. Text fields and selectable text keep it
// (cut / copy / paste); our own menus call preventDefault themselves.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, [contenteditable=true], .selectable") && !e.defaultPrevented) return;
  e.preventDefault();
});
