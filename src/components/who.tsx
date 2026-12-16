"use client";
/** "Who is this?": one tap says what a source is, or the person types a name. Only Cuegrade uses it; OBS keeps its own. */
import { useEffect, useRef, useState } from "react";
import { ANSWERS, LABEL_CHARS } from "@/engine/labels";
import { clearKind } from "@/engine/names";
import { actions, session, useStore } from "@/state/store";
import type { Block } from "@/state/view";

/** OBS's live input meter for this source, so you can make a sound and see whether it moves. */
function Hearing({ uuid }: { uuid: string }) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    let shown = 0;
    return session.listen(uuid, (peak) => {
      const db = 20 * Math.log10(Math.max(peak, 1e-6));
      shown = Math.max(shown * 0.85, Math.min(1, Math.max(0, (db + 60) / 60)));
      if (bar.current) bar.current.style.transform = `scaleX(${shown.toFixed(3)})`;
    });
  }, [uuid]);
  return (
    <div className="hearing">
      <span>Make a sound. If this moves, it’s that one.</span>
      <div aria-hidden="true">
        <i ref={bar} />
      </div>
    </div>
  );
}
export function Who({ b }: { b: Block }) {
  const live = useStore((s) => s.mode === "live-obs" && s.connected && !s.stale),
    src = b.source,
    [name, setName] = useState(src.typed ? b.name : ""),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector("button")?.focus({ preventScroll: true }), []);
  return (
    <div className="pan" ref={box} role="group" aria-label={`Who is ${b.name}?`}>
      <p>Who is this?</p>
      {live && src.obsUuid && <Hearing uuid={src.obsUuid} />}
      <div className="bs">
        {ANSWERS.map((a) => (
          <button
            key={a.kind}
            className="b q"
            aria-pressed={src.kind === a.kind}
            onClick={() => actions.setLabel(b.id, { name: a.name, kind: a.kind, typed: false })}
          >
            {a.say}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const kind = src.kind ?? (clearKind({ ...src, name, obsName: undefined }) ?? clearKind(src))?.key;
          actions.setLabel(b.id, { name, kind: kind ?? null, typed: true });
        }}
      >
        <label>
          Or type a name
          <input
            value={name}
            maxLength={LABEL_CHARS}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="b" disabled={!name.trim()}>
          Save
        </button>
      </form>
      <div className="bs">
        {src.obsName !== undefined && (
          <button className="link" onClick={() => actions.setLabel(b.id, null)}>
            Use the OBS name, {src.obsName}
          </button>
        )}
        <button className="link" onClick={() => actions.askWho(null)}>
          Close
        </button>
      </div>
    </div>
  );
}
