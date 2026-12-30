import { useEffect, useRef, useState } from "react";
import { web, type Bounds } from "../../services/web";
import { toast } from "../../stores/toastStore";
import type { ID } from "../../types";

/** Is anything of the app (menu, dialog, palette…) drawn over this box? Toasts don't count. */
function covered(el: HTMLElement, r: DOMRect): boolean {
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 13; x++) {
      const top = document.elementFromPoint(r.left + 1 + ((r.width - 2) * x) / 12, r.top + 1 + ((r.height - 2) * y) / 8);
      if (top && !el.contains(top) && !top.closest("[aria-live]")) return true;
    }
  return false;
}

/**
 * Keeps the native web view glued to a box of the UI. Native views always draw above the DOM, so
 * while something covers the box the page is swapped for a still of itself.
 */
export function NativePage({ id, url, size }: { id: ID; url: string; size: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const first = useRef(url);
  const [w, h] = size.split("x").map(Number);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    let raf = 0;
    let last = "";
    let checked = 0;
    let hidden = true;
    let created = false;
    let busy = false;
    let img: string | null = null;
    const swap = (next: string | null) => {
      if (img) URL.revokeObjectURL(img);
      img = next;
      setStill(next);
    };
    const place = async (b: Bounds) => {
      busy = true;
      try {
        if (!created) {
          // Back to a page that kept running: show it as it was; opening again would reload it.
          await web.bounds(id, b).catch(() => web.open(id, first.current, b)).catch((e) => toast({ kind: "error", title: "Couldn't open the page", detail: String(e) }));
          created = true;
        } else {
          if (!b.visible && b.w > 1) {
            const jpg = await web.still(id).catch(() => null);
            if (jpg && alive) swap(URL.createObjectURL(new Blob([jpg], { type: "image/jpeg" })));
            await new Promise((r) => requestAnimationFrame(r));
          }
          await web.bounds(id, b).catch(() => undefined);
          if (b.visible && img) window.setTimeout(() => alive && !hidden && swap(null), 120);
        }
      } finally {
        busy = false;
      }
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (busy) return;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      if (now - checked > 90) {
        checked = now;
        hidden = covered(el, r);
      }
      const b = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), visible: !hidden };
      const key = Object.values(b).join();
      if (key === last) return;
      last = key;
      void place(b);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      if (img) URL.revokeObjectURL(img);
      // The page stays alive in the background, like an agent whose tab is closed.
      void web.bounds(id, { x: 0, y: 0, w: 1, h: 1, visible: false }).catch(() => undefined);
    };
  }, [id]);

  return (
    <div className="flex h-full w-full items-center justify-center overflow-hidden bg-bg-2">
      <div
        ref={box}
        className={w ? "relative bg-bg ring-1 ring-line" : "relative h-full w-full bg-bg"}
        style={w ? { width: w, height: h, maxWidth: "100%", maxHeight: "100%" } : undefined}
      >
        {still && <img src={still} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover object-left-top" />}
      </div>
    </div>
  );
}
