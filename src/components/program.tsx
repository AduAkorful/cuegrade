"use client";
/** The answer as the program that drew it: proof the screen is generated, and readable without knowing OpenUI. */
import { useEffect, type CSSProperties, type ReactNode } from "react";
import { create } from "zustand";
import { actions, useStore, useView } from "@/state/store";

export const BY = {
  live: "Written by",
  replay: "A real AI answer, recorded earlier from",
  rules: "Made by simple rules, no AI",
  button: "Opened by a button, no AI",
} as const;

export const useCode = create<boolean>(() => false);
export const toggleCode = () => useCode.setState((on) => !on, true);

const TOKEN =
  /("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?)|\b([A-Z]\w*)(?=\()|^(\w+)(?=\s*=)|\b(null|true|false)\b/gm;
const KIND = ["str", "num", "comp", "name", "lit"] as const;
function paint(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    const k = m.slice(1).findIndex((x) => x !== undefined);
    out.push(
      line.slice(at, m.index),
      <span key={m.index} className={KIND[k]}>
        {m[0]}
      </span>,
    );
    at = m.index + m[0].length;
  }
  out.push(line.slice(at));
  return out;
}

export function Program() {
  const on = useCode(),
    g = useStore((s) => s.gen),
    key = useStore((s) => s.panelKey),
    open = useStore((s) => !!s.panel),
    v = useView();
  useEffect(() => useCode.setState(false, true), [key]);
  useEffect(() => {
    if (!on) return;
    // Runs after the app's own Escape handler has seen the view open and left the answer alone.
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setTimeout(() => useCode.setState(false, true));
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [on]);
  if (!on || !open || !g.program || !v) return null;
  const names = Object.fromEntries(v.blocks.map((b) => [b.id, b.name])),
    lines = g.program.split("\n"),
    used = [...new Set(g.components)].filter((c) => c !== "Stage");
  return (
    <section className="code" aria-label="The program behind this answer">
      <header>
        <p>
          <b>This screen is a program.</b> {BY[g.source]}
          {g.model ? ` ${g.model}` : ""}
          {g.ms ? `, in ${(g.ms / 1000).toFixed(1)} s` : ""}. Before drawing it, Cuegrade checked it: only
          sources that exist, a safe size, and no claim that anything is fixed.
        </p>
        <button className="b q" onClick={toggleCode} autoFocus>
          Back to the picture
        </button>
      </header>
      <pre>
        {lines.map((l, i) => {
          const ids = [...new Set([...l.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).filter((x) => names[x]))];
          return (
            <code key={i} style={{ "--i": Math.min(i, 24) } as CSSProperties}>
              {paint(l)}
              {ids.length > 0 && <i>{`  // ${ids.map((x) => names[x]).join(", ")}`}</i>}
            </code>
          );
        })}
      </pre>
      <footer>
        <span>OpenUI components in this answer:</span>
        {used.map((c) => (
          <b key={c}>{c}</b>
        ))}
        <button className="link" onClick={() => actions.open("details")}>
          Details
        </button>
      </footer>
    </section>
  );
}
