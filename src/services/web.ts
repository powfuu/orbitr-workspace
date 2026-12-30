import { invoke } from "@tauri-apps/api/core";

/** Typed bridge to the built-in browser (src-tauri/src/web). */
export interface Bounds { x: number; y: number; w: number; h: number; visible: boolean }

export interface CaptureMeta {
  id: string;
  kind: "recording" | "shot" | "state";
  title: string;
  url: string;
  at: number;
  projectId?: string;
  seconds?: number;
  bytes?: number;
  problems?: number;
  requests?: number;
  stores?: number;
}

export const web = {
  open: (id: string, url: string, bounds: Bounds) => invoke<void>("web_open", { id, url, bounds }),
  bounds: (id: string, bounds: Bounds) => invoke<void>("web_bounds", { id, bounds }),
  action: (id: string, action: "back" | "forward" | "reload" | "focus" | "devtools") => invoke<void>("web_action", { id, action }),
  eval: (id: string, script: string) => invoke<void>("web_eval", { id, script }),
  close: (id: string) => invoke<void>("web_close", { id }),
  still: (id: string) => invoke<ArrayBuffer>("web_still", { id }),
  shot: (id: string, copy: boolean) => invoke<string>("web_shot", { id, copy }),
  recordStart: (id: string) => invoke<number>("web_record_start", { id }),
  /** Saves the picture between two moments (epoch ms); filming goes on. */
  recordCut: (id: string, from: number, to: number, markers: number[]) =>
    invoke<{ item: string; startedAt: number; seconds: number; bytes: number; frames: number[] }>("web_record_cut", { id, from: Math.round(from), to: Math.round(to), markers: markers.map(Math.round) }),
  recordStop: (id: string) => invoke<void>("web_record_stop", { id }),
  devServers: () => invoke<{ url: string; title: string }[]>("web_dev_servers"),
};

export const captures = {
  create: (kind: string) => invoke<string>("web_item_new", { kind }),
  save: (item: string, files: Record<string, string>) => invoke<void>("web_item_save", { item, files }),
  list: () => invoke<CaptureMeta[]>("web_items"),
  read: (item: string, name: string) => invoke<ArrayBuffer>("web_item_read", { item, name }),
  text: async (item: string, name: string) => new TextDecoder().decode(await captures.read(item, name)),
  remove: (item: string) => invoke<void>("web_item_delete", { item }),
  share: (item: string, project: string) => invoke<string>("web_item_share", { item, project }),
  copy: (item: string, name: string) => invoke<void>("web_item_copy", { item, name }),
  path: (item: string) => invoke<string>("web_item_path", { item }),
};
