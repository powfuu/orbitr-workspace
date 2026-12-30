/** Stack traces and source maps: from "main.js:1:48213" back to "src/app/cart.ts:42". Pure. */
export interface Frame {
  fn: string;
  url: string;
  line: number;
  col: number;
}

/** Reads Chromium ("at fn (url:1:2)") and WebKit ("fn@url:1:2") stacks. */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const out: Frame[] = [];
  for (const l of stack.split("\n")) {
    const m = /^\s*at (?:(.*?) \()?(\S+?):(\d+):(\d+)\)?$/.exec(l) ?? /^(.*?)@(\S+?):(\d+):(\d+)$/.exec(l.trim());
    if (m && /^(https?|webpack|blob):/.test(m[2]!)) out.push({ fn: (m[1] ?? "").replace(/^async /, "") || "(anonymous)", url: m[2]!, line: Number(m[3]), col: Number(m[4]) });
  }
  return out;
}

export interface SourceMap {
  sources: (string | null)[];
  sourceRoot?: string;
  names?: string[];
  mappings: string;
  sections?: { offset: { line: number; column: number }; map: SourceMap }[];
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const DIGIT = new Map([...B64].map((c, i) => [c, i]));

/** Original position of a generated one (line 1-based, col 1-based as in stacks). */
export function originalPosition(map: SourceMap, line: number, col: number): { source: string; line: number; col: number } | null {
  if (map.sections) {
    const s = map.sections.filter((x) => x.offset.line < line - 1 || (x.offset.line === line - 1 && x.offset.column <= col - 1)).at(-1);
    return s ? originalPosition(s.map, line - s.offset.line, s.offset.line === line - 1 ? col - s.offset.column : col) : null;
  }
  let [src, sl, sc] = [0, 0, 0];
  let hit: [number, number, number] | null = null;
  const rows = map.mappings.split(";");
  for (let i = 0; i < Math.min(line, rows.length); i++) {
    let gen = 0;
    for (const seg of rows[i]!.split(",")) {
      if (!seg) continue;
      const v: number[] = [];
      let [value, shift] = [0, 0];
      for (const ch of seg) {
        const d = DIGIT.get(ch) ?? 0;
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = shift = 0;
        }
      }
      gen += v[0] ?? 0;
      if (v.length < 4) continue;
      src += v[1]!;
      sl += v[2]!;
      sc += v[3]!;
      if (i === line - 1 && gen <= col - 1) hit = [src, sl, sc];
    }
  }
  const source = hit && map.sources[hit[0]];
  return hit && source ? { source: (map.sourceRoot ? map.sourceRoot.replace(/\/?$/, "/") : "") + source, line: hit[1] + 1, col: hit[2] + 1 } : null;
}

/** The map a script points at: inline (decoded) or the address of its .map file. */
export function mapReference(script: string, url: string): { inline: string } | { url: string } | null {
  const ref = [...script.matchAll(/\/\/[#@]\s*sourceMappingURL=(\S+)/g)].at(-1)?.[1];
  if (!ref) return null;
  const data = /^data:application\/json[^,]*?(;base64)?,(.*)$/.exec(ref);
  if (data) return { inline: data[1] ? new TextDecoder().decode(Uint8Array.from(atob(data[2]!), (c) => c.charCodeAt(0))) : decodeURIComponent(data[2]!) };
  try {
    return { url: new URL(ref, url).href };
  } catch {
    return null;
  }
}

/** Source name of a map → path inside the project ("webpack:///./src/a.ts", "/@fs/…", "../src/a.ts"). */
export function projectPath(source: string, scriptUrl: string, root = ""): string {
  let s = source.replace(/^(webpack|vite|ng|turbopack|rsbuild):\/\/\/?/, "").replace(/^\[project\]\//, "").replace(/\?.*$/, "");
  if (/^https?:/.test(s) || (!s.startsWith("/") && !/^(webpack|ng|turbopack)/.test(source))) {
    try {
      s = decodeURIComponent(new URL(s, scriptUrl).pathname);
    } catch {
      /* keep as is */
    }
  }
  s = s.replace(/^\/@fs/, "");
  const base = root.replace(/\\/g, "/").replace(/\/$/, "");
  if (base && s.startsWith(base + "/")) return s.slice(base.length + 1);
  return s.replace(/^(\.?\/)+/, "").replace(/^(\.\.\/)+/, "");
}

/** Library and framework frames: hidden when looking for the line that matters. */
export const isLibrary = (path: string) => /node_modules|\.vite\/deps|\/chunk-|^chunk-|polyfills|zone\.js|webpack\/(runtime|bootstrap)|@vite\/client|@angular|vendor/.test(path);
