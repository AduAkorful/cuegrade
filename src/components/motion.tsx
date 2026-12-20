"use client";
/** Motion that says something: what was asked, where a sound goes, and what a change did. Levels shown here are always OBS's own. */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import type { PatchOperation } from "@/domain/schemas";
import { session, useStore } from "@/state/store";
import { cx } from "./ui";

export const calm = () =>
  typeof window === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Opens up the top of the level scale, where speech and music live, so movement can be seen. */
const punch = (v: number) => Math.min(1, Math.max(0, (v - 0.5) / 0.45)) ** 1.5;
const out = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

const swing = new Map<string, number>();
/** Names stand taller with their source's real level. A muted or ducked source visibly stops. */
export function dance(nm: HTMLElement, id: string, uuid: string | undefined) {
  const now = uuid && session.levelsFlowing && !calm() ? punch(session.levelTrace(uuid, 0.18, 1)[0] ?? 0) : 0,
    was = swing.get(id) ?? 0,
    v = now > was ? was + (now - was) * 0.55 : was + (now - was) * 0.16;
  swing.set(id, v);
  nm.style.scale = v > 0.004 ? `1 ${(1 + v * 0.1).toFixed(3)}` : "";
}

/** Where each block's bars were last drawn, inside its first cell. */
export const bars = new Map<string, { cy: number; amp: number; left: number; right: number }>();

/** The request flies up from the box and stays on screen while it is worked on. The answer then takes its place. */
export function Headline({
  text,
  asked,
  top,
}: {
  text: string;
  asked: string | null;
  top: RefObject<HTMLHeadingElement | null>;
}) {
  // Typed and generated words use straight apostrophes; the page's own use curly ones.
  const said = (asked ?? text).replace(/(\w)'(\w)/g, "$1’$2");
  useLayoutEffect(() => {
    if (asked) scrollTo({ top: 0, behavior: "instant" });
    const h = top.current,
      box = document.querySelector(".talk form")?.getBoundingClientRect();
    if (!asked || !h || !box || calm()) return;
    h.querySelectorAll<HTMLElement>("span").forEach((w, i) => {
      const r = w.getBoundingClientRect();
      w.animate(
        [
          {
            translate: `${box.left + 24 - r.left + i * 14}px ${box.top - r.top}px`,
            scale: "0.3",
            opacity: 0.9,
          },
          { opacity: 1, offset: 0.3 },
          { translate: "0 0", scale: "1" },
        ],
        { duration: 620, delay: i * 22, easing: "cubic-bezier(.2,.9,.2,1)", fill: "backwards" },
      );
    });
  }, [asked, top]);
  return (
    <h1
      ref={top}
      tabIndex={-1}
      aria-live="polite"
      aria-atomic="true"
      className={cx(asked && "asked")}
      style={{ "--n": Math.max(16, said.length) } as CSSProperties}
    >
      {said.split(" ").map((w, i) => [
        i ? " " : "",
        <span key={`${said}${i}`} style={{ "--i": Math.min(i, 8) } as CSSProperties}>
          {w}
        </span>,
      ])}
    </h1>
  );
}

/** A source that lowers another one. Planned links are only an outline until OBS has them. */
export interface Link {
  from: string;
  to: string;
  live: boolean;
}
type Kind = "dust" | "shut" | "open" | "wave" | "up" | "down" | "plug" | "ring";
const kindOf = (o: PatchOperation): Kind => {
  if (o.field === "muted") return o.after ? "shut" : "open";
  if (o.field === "volume") return o.after > o.before ? "up" : "down";
  if (o.field === "tone") return "wave";
  if (o.field === "filter" && o.after?.on) {
    const under = o.after.settings.sidechain_source;
    if (/noise|expander/.test(o.kind)) return "dust";
    if (o.kind === "compressor_filter" && typeof under === "string" && under !== "none") return "plug";
    if (o.kind === "gain_filter" || o.kind === "upward_compressor_filter") return "up";
    return "wave";
  }
  return "ring";
};
interface Hit {
  id: string;
  kind: Kind;
  at: number;
  bits: { x: number; y: number; r: number; go: number; up: number }[];
}
const DUST = 520,
  HIT_MS = 1500,
  /** When the colour covering a changed block has lifted far enough to see its bars. */
  COVER_MS = 1180;

/** One canvas over the blocks for everything that crosses from one to another or leaves one. */
export function Fx({ links, hues }: { links: Link[]; hues: Record<string, string> }) {
  const ref = useRef<HTMLCanvasElement>(null),
    applied = useStore((s) => s.applied),
    data = useRef({ links, hues }),
    seen = useRef(applied?.patchId),
    hits = useRef<Hit[]>([]);
  useLayoutEffect(() => {
    data.current = { links, hues };
  });
  useEffect(() => {
    if (!applied || applied.patchId === seen.current) return;
    seen.current = applied.patchId;
    // On a phone the changed block may be under the footer. Looked at again once the blocks have their final size.
    const reveal = () => {
      const first = document.querySelector(`[data-id="${CSS.escape(applied.ops[0]?.sourceId ?? "")}"]`),
        r = first?.getBoundingClientRect(),
        foot = document.querySelector(".foot")?.getBoundingClientRect().top ?? innerHeight;
      if (r && (r.top < 0 || r.bottom > foot + 2))
        first!.scrollIntoView({ block: "center", inline: "nearest", behavior: calm() ? "auto" : "smooth" });
    };
    reveal();
    const again = setTimeout(reveal, 750);
    if (calm()) return () => clearTimeout(again);
    const at = performance.now() + COVER_MS,
      order = Object.keys(data.current.hues).slice(0, 13);
    hits.current = applied.ops
      .filter((o, i, all) => all.findIndex((x) => x.sourceId === o.sourceId && kindOf(x) === kindOf(o)) === i)
      .map((o) => ({
        id: o.sourceId,
        kind: kindOf(o),
        at: at + Math.max(0, order.indexOf(o.sourceId)) * 60,
        bits:
          kindOf(o) === "dust"
            ? Array.from({ length: DUST }, () => ({
                x: Math.random(),
                y: (Math.random() + Math.random()) / 2,
                r: 0.8 + Math.random() * 2.4,
                go: 0.4 + Math.random(),
                up: Math.random() - 0.6,
              }))
            : [],
      }));
    return () => clearTimeout(again);
  }, [applied]);
  useEffect(() => {
    let raf = 0,
      clean = false;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cv = ref.current,
        pic = cv?.parentElement?.querySelector<HTMLElement>(".pic");
      if (!cv || !pic) return;
      const now = performance.now(),
        { links, hues } = data.current;
      hits.current = hits.current.filter((h) => now < h.at + HIT_MS);
      if (!links.length && !hits.current.length) {
        if (!clean) cv.width = cv.width + 0;
        clean = true;
        return;
      }
      clean = false;
      const k = Math.min(2, devicePixelRatio || 1),
        o = cv.getBoundingClientRect(),
        W = Math.round(o.width * k),
        H = Math.round(o.height * k);
      if (cv.width !== W || cv.height !== H) {
        cv.width = W;
        cv.height = H;
      }
      const c = cv.getContext("2d")!;
      c.setTransform(k, 0, 0, k, 0, 0);
      c.clearRect(0, 0, o.width, o.height);
      const frame = pic.getBoundingClientRect();
      c.save();
      c.beginPath();
      c.rect(frame.left - o.left, frame.top - o.top, frame.width, frame.height);
      c.clip();
      const at = (id: string) => {
        const e = pic.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`),
          b = bars.get(id);
        if (!e || !b) return null;
        const r = e.getBoundingClientRect(),
          words = e.querySelector(".st") ?? e.querySelector(".nm");
        return {
          x: r.left - o.left,
          y: r.top - o.top,
          w: r.width,
          h: r.height,
          // How far down the block its name and status reach, so a ring can stay clear of them.
          under: words ? words.getBoundingClientRect().bottom - r.top : 0,
          ...b,
        };
      };
      for (const l of links) {
        const a = at(l.from),
          b = at(l.to);
        if (a && b)
          cable(
            c,
            a,
            b,
            l,
            hues,
            now,
            hits.current.find((h) => h.kind === "plug" && h.id === l.to),
          );
      }
      for (const h of hits.current) {
        const b = at(h.id);
        if (b && now >= h.at) hit(c, h, b, hues[h.id] ?? "#fff", (now - h.at) / HIT_MS);
      }
      c.restore();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas className="fxc" ref={ref} aria-hidden="true" />;
}

interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  cy: number;
  amp: number;
  left: number;
  right: number;
  under: number;
}
const PIECES = 40;
/** The level at the far end is what the voice was a moment ago, so each word is seen travelling. */
function cable(
  c: CanvasRenderingContext2D,
  a: Spot,
  b: Spot,
  l: Link,
  hues: Record<string, string>,
  now: number,
  plug: Hit | undefined,
) {
  const stacked = Math.abs(a.x - b.x) < 8,
    right = b.x > a.x,
    p0 = stacked
      ? { x: a.x + a.w - 12, y: a.y + a.cy }
      : { x: right ? a.x + a.right : a.x + a.left, y: a.y + a.cy },
    p1 = stacked
      ? { x: b.x + b.w - 12, y: b.y + b.cy }
      : { x: right ? b.x + b.left : b.x + b.right, y: b.y + b.cy },
    sag = stacked ? 0 : Math.min(90, 26 + Math.abs(p1.x - p0.x) * 0.12),
    point = (u: number) => {
      const q = 1 - u,
        mx = (p0.x + p1.x) / 2 - (stacked ? 26 : 0),
        my = (p0.y + p1.y) / 2 + sag * 2;
      return {
        x: q * q * p0.x + 2 * q * u * mx + u * u * p1.x,
        y: q * q * p0.y + 2 * q * u * my + u * u * p1.y,
      };
    },
    blend = c.createLinearGradient(p0.x, p0.y, p1.x + 0.1, p1.y + 0.1);
  blend.addColorStop(0, hues[l.from] ?? "#fff");
  blend.addColorStop(1, hues[l.to] ?? "#fff");
  const path = (to: number) => {
    c.beginPath();
    for (let i = 0; i <= PIECES * to; i++) {
      const p = point(i / PIECES);
      if (i) c.lineTo(p.x, p.y);
      else c.moveTo(p.x, p.y);
    }
  };
  let arrived = true;
  c.lineCap = "round";
  if (!l.live) {
    path(1);
    c.strokeStyle = "#0c0e12";
    c.lineWidth = 8;
    c.stroke();
    c.strokeStyle = "#fff";
    c.lineWidth = 3;
    c.setLineDash([2, 10]);
    c.lineDashOffset = calm() ? 0 : -now / 28;
    c.stroke();
    c.setLineDash([]);
  } else {
    const t = plug ? out((now - plug.at + 560) / 600) : 1;
    arrived = t >= 1;
    path(t);
    c.strokeStyle = "#0c0e12";
    c.lineWidth = 12;
    c.stroke();
    c.strokeStyle = blend;
    c.lineWidth = 4;
    c.stroke();
    const uuid = useStore.getState().snapshot?.sources.find((x) => x.id === l.from)?.obsUuid,
      trace = uuid && session.levelsFlowing && !calm() ? session.levelTrace(uuid, 0.8, 10) : null;
    if (trace && t >= 1)
      for (let i = 0; i < PIECES; i++) {
        const u = i / PIECES,
          j = (1 - u) * (trace.length - 1),
          f = Math.floor(j),
          v = punch(trace[f]! + (trace[Math.min(trace.length - 1, f + 1)]! - trace[f]!) * (j - f));
        if (v < 0.05) continue;
        const p = point(u),
          q = point(u + 1 / PIECES);
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(q.x, q.y);
        c.strokeStyle = blend;
        c.globalAlpha = 0.35 * v;
        c.lineWidth = 8 + 26 * v;
        c.stroke();
        c.globalAlpha = v;
        c.strokeStyle = "#fff";
        c.lineWidth = 2 + 7 * v;
        c.stroke();
      }
    c.globalAlpha = 1;
  }
  for (const p of arrived ? [p0, p1] : [p0]) {
    c.beginPath();
    c.arc(p.x, p.y, 7, 0, 7);
    c.fillStyle = l.live ? "#fff" : "#0c0e12";
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = l.live ? "#0c0e12" : "#fff";
    c.stroke();
  }
}
/** What a change did to one block, once. t runs from 0 to 1. */
function hit(c: CanvasRenderingContext2D, h: Hit, b: Spot, hue: string, t: number) {
  const cy = b.y + b.cy,
    x0 = b.x + b.left,
    w = b.right - b.left;
  c.save();
  c.beginPath();
  // Dust is the one thing that leaves its block.
  if (h.kind === "dust") c.rect(0, b.y, 1e5, b.h);
  else c.rect(b.x, b.y, b.w, b.h);
  c.clip();
  if (h.kind === "dust") {
    c.fillStyle = "#e6e9ee";
    for (const p of h.bits) {
      const d = Math.max(0, t * 1.35 - p.x * 0.3),
        go = d * d * 900 * p.go;
      c.globalAlpha = Math.max(0, 1 - d * 1.1) * 0.9;
      c.fillRect(
        x0 + p.x * w + go,
        cy + (p.y - 0.5) * b.amp * 3 + p.up * go * 0.22 + Math.sin(d * 9 + p.go * 9) * 5,
        p.r,
        p.r,
      );
    }
  } else if (h.kind === "shut" || h.kind === "open") {
    // Like an old screen switching off: the picture folds to a line, then the line to a dot.
    const q = h.kind === "shut" ? t : 1 - t,
      fold = 1 - out(q / 0.45),
      line = 1 - out((q - 0.4) / 0.45);
    c.fillStyle = "#fff";
    c.globalAlpha = q < 0.45 ? 0.25 + 0.75 * out(q / 0.45) : line > 0 ? 1 : 0;
    const hh = Math.max(2, b.amp * fold),
      ww = Math.max(5, w * (q < 0.4 ? 1 : line));
    c.fillRect(x0 + (w - ww) / 2, cy - hh, ww, hh * 2);
  } else if (h.kind === "wave") {
    const head = t * 1.5 - 0.25,
      edge = (u: number) => Math.min(1, Math.max(0, u)),
      pulse = c.createLinearGradient(x0, 0, x0 + w, 0);
    pulse.addColorStop(edge(head - 0.42), "#fff0");
    pulse.addColorStop(edge(head), "#fff");
    pulse.addColorStop(edge(head + 0.42), "#fff0");
    c.strokeStyle = pulse;
    c.lineWidth = 7;
    c.lineJoin = "round";
    c.globalAlpha = t > 0.8 ? (1 - t) / 0.2 : 1;
    c.beginPath();
    for (let x = 0; x <= w; x += 4) {
      const d = (x / w - head) / 0.2,
        y = Math.exp(-d * d) * Math.sin(x / 13 - t * 22) * b.amp * 0.95;
      if (x) c.lineTo(x0 + x, cy + y);
      else c.moveTo(x0, cy + y);
    }
    c.stroke();
  } else if (h.kind === "up" || h.kind === "down") {
    const dir = h.kind === "up" ? -1 : 1;
    c.fillStyle = "#fff";
    for (let i = 0; i < 7; i++) {
      const u = t * 1.6 - i * 0.09;
      if (u <= 0 || u >= 1) continue;
      c.globalAlpha = Math.sin(u * Math.PI) * 0.9;
      const ww = w * (h.kind === "up" ? 0.35 + 0.65 * u : 1 - 0.65 * u);
      c.fillRect(x0 + (w - ww) / 2, cy - dir * b.amp + dir * u * b.amp * 2, ww, 6);
    }
  } else {
    const at = h.kind === "plug" ? x0 : x0 + w / 2,
      // The ring grows from the bars but stops short of the block's name, which must stay readable.
      reach = Math.min(Math.max(b.w, b.h) * 0.9, Math.max(b.amp * 1.3, b.cy - b.under - 14));
    c.strokeStyle = h.kind === "plug" ? "#fff" : hue;
    for (let i = 0; i < 3; i++) {
      const u = out(t * 1.3 - i * 0.14);
      if (u <= 0 || u >= 1) continue;
      c.globalAlpha = 1 - u;
      c.lineWidth = 14 * (1 - u) + 1;
      c.beginPath();
      c.arc(at, cy, u * reach, 0, 7);
      c.stroke();
    }
  }
  c.restore();
}
