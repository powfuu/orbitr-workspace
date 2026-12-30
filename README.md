# Orbitr Workspace

> Your agents. Your terminals. One workspace.

Terminal-first desktop workspace for AI coding agents. Tauri 2 · Rust · React · TypeScript · Tailwind v4 · Zustand · Framer Motion.

## Install on Windows (one click)

```bash
git clone https://github.com/powfuu/orbitr-workspace.git
```

Then double-click **`setup.cmd`** in the cloned folder. It installs whatever is missing
(Node, Rust, Visual Studio C++ Build Tools, CMake, libclang) with winget, builds Orbitr,
installs it for your user (Start menu + desktop shortcut) and opens it. Accept the Windows
permission prompt if one appears while the Build Tools install.

To update: `git pull` and run `setup.cmd` again. Options: `setup.cmd -NoInstall` (only build the
installer in `src-tauri\target\release\bundle\nsis\`), `setup.cmd -NoLaunch`.

## Prerequisites

- Node 20+
- Rust stable (`rustup default stable`). With Homebrew's rustup, add it to PATH:
  `export PATH="$(brew --prefix rustup)/bin:$PATH"`
- macOS: Xcode Command Line Tools · Windows: WebView2 + MSVC build tools

## Run

```bash
npm install
npm run tauri dev      # native desktop app (Vite on :1420 + Rust)
npm run dev            # frontend only, in a browser (no native APIs)
npm run typecheck
npm run tauri build    # release bundle
```

## Shortcuts (⌘ on macOS, Ctrl on Windows)

| Keys | Action |
|---|---|
| Mod+K | Command palette |
| Mod+B | Toggle sidebar |
| Mod+J | Toggle terminal panel |
| Mod+T | New terminal |
| Mod+1…9 | Go to project |
| Mod+Shift+1…9 | Switch workspace |
| Option/Alt+1…9 | Go to tab (9 = last) |
| Ctrl+1…9 (Ctrl+Alt on Windows) | Go to terminal |
| Mod+N | Start agent |
| Mod+, | Settings |
| Ctrl+Tab / Mod+Shift+[ ] | Cycle tabs |
| Mod+\\ / Mod+Shift+\\ | Split pane right / down |
| Mod+Shift+V | Voice input |
| Cmd+F (macOS) / Ctrl+Shift+F | Find in terminal or agent output |
| Mod+Shift+L | Toggle agent timeline |
| ? or Mod+/ | Keyboard shortcuts |
| Mod+E | Open Vim/Neovim in the current project |
| Mod+P | Fuzzy-find a file and open it in Vim (name:line jumps) |
| Mod+W | Close tab |
| Mod+R / Mod+L (inside a web page) | Reload / go to the address bar |

## Web engine

A **Web** tab is a real browser (WKWebView on macOS, WebView2 on Windows) with a debugger around it. Open one from the sidebar, the palette or a project; it lists the dev servers running on your machine.

- **Console, Problems, Network**: logs, a prompt that runs in the page, and errors grouped with a likely cause and their source line through source maps. *Fix* hands one to an agent.
- **State**: reads the app's stores (Redux, NgRx, NGXS, Zustand with devtools, Pinia, Vuex, TanStack Query, Angular services/components/signals, or any global variable you watch) plus storage and cookies. Save, compare and restore them.
- **Session**: everything that happened, in order. Drag over the lines to choose a piece (or press *start here* and go through the flow), tick console, network, stores or video, and copy it or send it to an agent. *Keep video* films in the background (last 5 minutes), so a piece chosen afterwards has picture too.
- **Keep state** (check in the toolbar): a reload, yours or the dev server's after saving a file, comes back to the same point: services, stores, route, forms and scroll. Only what your flow changed is put back, so new values in the code win. Shift+reload starts clean. In React and Vue, component-local state is left to their own hot reload.
- **Record / Screenshot / Pick element**: every capture keeps the console, network and stores of its moment. *Send* copies it to `<project>/.orbitr/` (git-ignored) with a `report.md` the agent reads: timeline, stills, problems and state changes. Tokens, passwords and cookies are redacted there.

Saved states keep the real values, sessions included, only in the app's data folder on this machine. Not saved: IndexedDB and HttpOnly cookies. Content inside iframes isn't inspected.

## Layout

```
src/
  app/            App root
  components/     layout · sidebar · tabs · workspace · terminal · palette · ui
  features/       agents (registry) · projects · tabs · commands · web (debugger, captures, reports)
  stores/         layout · workspace · tabs · sessions (Zustand)
  hooks/ lib/ types/ styles/
src-tauri/src/
  commands/       Tauri commands (system::platform_info)
  web/            built-in browser: native views, page bridge, recorder, capture library
```

## Status

| Phase | State |
|---|---|
| 1 Visual foundation | ✅ shell, sidebar, tabs, resizable/collapsible panels, palette, persistence of layout/workspaces/projects |
| 2 Terminal engine (xterm.js + portable-pty) | ✅ real shells, multi-session, resize, kill, restart |
| 3 Agents (Claude Code, Codex) | ✅ launched via login shell in PTY, start/stop/restart, install detection |
| 4 Workspace management | ✅ file-backed persistence, per-workspace tabs, session restore with scrollback, chat history + resume, live agent activity |
| 5 Polish | ✅ settings, toasts, error boundaries, native notifications, WebGL terminals, Cmd-click links, more shortcuts |

Session/process state (`stores/sessionStore.ts`) is deliberately not persisted — OS processes don't survive restarts; agent tabs are dropped on restore.

Rust tests: `cd src-tauri && cargo test`

## Releases

Signed macOS/Windows builds and in-app auto-update via GitHub Releases. See [RELEASING.md](RELEASING.md).
