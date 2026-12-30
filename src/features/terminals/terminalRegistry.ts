import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { SearchAddon } from "@xterm/addon-search";
import { WebglAddon } from "@xterm/addon-webgl";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { currentTheme, onThemeChange } from "../theme/applyTheme";
import { ensureTerminalFont, terminalFontFamily, useFonts } from "./fonts";
import { useSettings, type Settings } from "../../stores/settingsStore";
import { isTauri, isWindows } from "../../lib/platform";
import type { ID } from "../../types";
import { useSessions } from "../../stores/sessionStore";
import { AGENTS, isEditor } from "../agents/registry";

const isEditorSession = (id: ID) => {
  const a = useSessions.getState().agents.find((x) => x.id === id);
  return !!a && isEditor(a.kind);
};

/**
 * Windows: an image on the clipboard can't be typed into a PTY, so press the agent's own
 * "paste image" key and let it read the clipboard. Plain terminals get Alt+V (Claude Code's key).
 */
function pasteImage(id: ID, term: Terminal, e: ClipboardEvent) {
  const data = e.clipboardData;
  if (!data || isEditorSession(id) || data.getData("text/plain") || ![...data.items].some((i) => i.type.startsWith("image/"))) return;
  e.preventDefault();
  e.stopPropagation();
  const agent = useSessions.getState().agents.find((x) => x.id === id);
  term.input(!agent || AGENTS[agent.kind]?.altVPastesImage ? "\x1bv" : "\x16", true);
}

/**
 * Owns xterm.js instances outside React. Each terminal lives in its own DOM node
 * that is moved between containers, so switching tabs or collapsing the panel
 * never loses scrollback or interrupts output.
 */
interface Entry {
  term: Terminal;
  fit: FitAddon;
  serializer: SerializeAddon;
  search: SearchAddon;
  host: HTMLDivElement;
  opened: boolean;
}

const entries = new Map<ID, Entry>();
const fontsReady = document.fonts.load('13px "JetBrains Mono"').catch(() => undefined);

const optionsFrom = (s: Settings) => ({
  theme: currentTheme().terminal,
  // Light themes: agents (Claude Code…) assume a dark terminal — pale and dimmed text would vanish
  // on white. xterm darkens any colour below this contrast against its background.
  minimumContrastRatio: currentTheme().mode === "light" ? 4.5 : 1,
  fontFamily: terminalFontFamily(s.terminalFont),
  fontSize: s.terminalFontSize,
  cursorStyle: s.cursorStyle,
  cursorBlink: s.cursorBlink,
  scrollback: s.scrollback,
});

/** Re-applies options and redraws every terminal (glyph atlas included). */
function refreshAll() {
  const opts = optionsFrom(useSettings.getState());
  for (const [id, e] of entries) {
    Object.assign(e.term.options, opts);
    e.term.clearTextureAtlas();
    e.term.refresh(0, e.term.rows - 1);
    terminalRegistry.fit(id);
  }
}

// Settings changes apply live; a newly chosen font is loaded first.
useSettings.subscribe((s, prev) => {
  if (s.terminalFont !== prev.terminalFont) void ensureTerminalFont(s.terminalFont).then(refreshAll);
  else refreshAll();
});
onThemeChange(() => refreshAll());
// Fonts arrive asynchronously at startup (read from disk): redraw once they're registered.
useFonts.subscribe((s, prev) => {
  if (s.loaded !== prev.loaded || s.ready !== prev.ready) refreshAll();
});

/** GPU renderer; falls back to the DOM renderer if WebGL is unavailable or the context is lost. */
function loadWebgl(term: Terminal) {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    /* DOM renderer */
  }
}

export const terminalRegistry = {
  create(id: ID): Terminal {
    // Never replace a live instance: at launch the view can attach (and open) a terminal before
    // the restore step asks for it. Replacing it left the screen showing an empty, orphaned
    // terminal while the agent wrote into a new one — the black-until-tab-switch bug.
    const existing = entries.get(id)?.term;
    if (existing) return existing;
    const term = new Terminal({
      lineHeight: 1.25,
      macOptionIsMeta: true,
      allowProposedApi: true,
      ...optionsFrom(useSettings.getState()),
    });
    const fit = new FitAddon();
    const serializer = new SerializeAddon();
    term.loadAddon(fit);
    term.loadAddon(serializer);
    const search = new SearchAddon();
    term.loadAddon(search);
    // Cmd/Ctrl+click opens http(s) links in the system browser.
    term.loadAddon(
      new WebLinksAddon((e, uri) => {
        if ((e.metaKey || e.ctrlKey) && /^https?:\/\//i.test(uri) && isTauri) void openUrl(uri);
      }),
    );
    // Terminals can't tell Ctrl+Shift+F from Ctrl+F. In Vim/Neovim tabs send the CSI u form
    // (ESC [ <code> ; 6 u) so mappings like <C-S-f> work; shells keep the classic bytes.
    term.attachCustomKeyEventHandler((e) => {
      // Windows: xterm would send Ctrl+V as ^V and cancel the browser's paste. Skip it so the native
      // paste event fires. Vim/Neovim keep Ctrl+V (visual block); Shift+Insert pastes there.
      if (isWindows && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "v" && !isEditorSession(id)) return false;
      if (e.type !== "keydown" || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return true;
      const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
      if (!letter || !isEditorSession(id)) return true;
      e.preventDefault();
      term.input(`\x1b[${letter.toLowerCase().charCodeAt(0)};6u`, true);
      return false;
    });
    const host = document.createElement("div");
    host.className = "h-full w-full";
    // Capture: runs before xterm's own paste handler, which only knows text.
    if (isWindows) host.addEventListener("paste", (e) => pasteImage(id, term, e), true);
    entries.set(id, { term, fit, serializer, search, host, opened: false });
    return term;
  },

  get: (id: ID) => entries.get(id)?.term,

  async attach(id: ID, container: HTMLElement) {
    // The view can mount before the PTY spawn creates the instance: create it here so the
    // spawn (which reuses existing entries) writes into the terminal that is on screen.
    if (!entries.has(id)) this.create(id);
    const e = entries.get(id)!;
    container.appendChild(e.host);
    if (!e.opened) {
      await fontsReady;
      // At startup the window (or a sliding pane) can still be 0×0. Opening xterm — and the
      // WebGL renderer — into a zero-size box leaves a canvas that never paints until the
      // terminal is re-attached (the "black until you switch tabs" bug). Wait for a real size.
      for (let i = 0; i < 120 && e.host.isConnected && (e.host.clientWidth === 0 || e.host.clientHeight === 0); i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      // Rapid tab switching: another attach may have opened it, or the view is already gone.
      if (entries.get(id) !== e || !e.host.isConnected) return;
      if (!e.opened) {
        e.term.open(e.host);
        loadWebgl(e.term);
        e.opened = true;
      }
    }
    if (!e.host.isConnected) return;
    this.fit(id);
    try {
      e.term.refresh(0, e.term.rows - 1);
    } catch {
      /* renderer swapped mid-switch */
    }
  },

  detach(id: ID) {
    entries.get(id)?.host.remove();
  },

  fit(id: ID) {
    const e = entries.get(id);
    if (!e?.opened || !e.host.isConnected || e.host.clientWidth === 0) return;
    try {
      const { cols, rows } = e.term;
      e.fit.fit();
      if (cols !== e.term.cols || rows !== e.term.rows) e.term.refresh(0, e.term.rows - 1);
      // The WebGL canvas is cleared when it resizes (e.g. opening the timeline); repaint the
      // screen on the next frame so it never stays black until new output arrives.
      requestAnimationFrame(() => {
        if (entries.get(id) === e && e.host.isConnected) e.term.refresh(0, e.term.rows - 1);
      });
    } catch {
      /* renderer not ready yet */
    }
  },

  /** Screen + scrollback as ANSI, for restoring after restart. */
  serialize: (id: ID, lines = 1000) => entries.get(id)?.serializer.serialize({ scrollback: lines }),

  /** Search addon of a terminal (find next/previous, match decorations). */
  search: (id: ID) => entries.get(id)?.search,

  focus: (id: ID) => entries.get(id)?.term.focus(),

  dispose(id: ID) {
    const e = entries.get(id);
    if (!e) return;
    e.term.dispose();
    e.host.remove();
    entries.delete(id);
  },
};
