"use client";
import { useRef, useState, type ReactNode } from "react";
import type { AudioSource } from "@/domain/schemas";
import { huesFor, mentions } from "@/engine/names";
import { ideas } from "@/openui/standard";
import { actions, currentScene, useStore, useView } from "@/state/store";
import { Icon, cx } from "./ui";

/** Before a setup is open there are no real names yet, so everyday words light up instead. */
const USUAL = ["Mic", "Guest", "Game", "Music", "Talkback", "Discord"].map(
  (name) => ({ id: name, name, inputKind: "", flags: [] as string[] }) as unknown as AudioSource,
);
const FIRST = [
  "A podcast with a guest, each voice on its own track",
  "Gameplay with my mic, but not my Discord call",
  "My mic is too quiet next to the game",
];
/** One box for everything. Names light up as they are typed, in the colour of their block. */
export function Talk({ onHot }: { onHot: (ids: string[]) => void }) {
  const s = useStore(),
    v = useView(),
    box = useRef<HTMLTextAreaElement>(null),
    root = useRef<HTMLDivElement>(null),
    [text, setText] = useState(""),
    [focus, setFocus] = useState(false);
  const sources = v?.blocks.map((b) => b.source) ?? USUAL,
    hue = huesFor(sources),
    busy = s.gen.status === "working",
    r = s.reply,
    hot = (t: string, on: boolean) =>
      onHot(on ? [...new Set(mentions(t, sources).flatMap((m) => m.ids))] : []);
  const type = (t: string) => {
    setText(t);
    hot(t, true);
    if (t && r && !busy) actions.dismiss();
  };
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    hot("", false);
    void actions.ask(t);
  };
  const parts: ReactNode[] = [];
  let at = 0;
  for (const m of mentions(text, sources)) {
    parts.push(
      text.slice(at, m.start),
      <mark key={m.start} style={{ "--c": hue[m.ids[0]!]![0] } as React.CSSProperties}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    at = m.end;
  }
  parts.push(text.slice(at));
  // While a block is waiting for its button, ideas would sit on top of that button.
  const tips =
    focus && !text && !s.panel && !r && !busy && !v?.off.length ? (v ? ideas(currentScene()) : FIRST) : [];
  const pick = (run: () => void) => () => {
    actions.dismiss();
    run();
  };
  return (
    <div
      className={cx("talk", busy && "busy")}
      ref={root}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget)) {
          setFocus(false);
          hot("", false);
        }
      }}
    >
      <div className="up" aria-live="polite">
        {busy ? (
          <div className="ans bsy">
            <p>Working it out…</p>
            <button type="button" onClick={actions.stopAsking}>
              Stop
            </button>
          </div>
        ) : r?.choices ? (
          <div className="ideas q">
            <p>
              {r.text}
              {s.gen.note && s.gen.source === "rules" ? <small> {s.gen.note}</small> : null}
            </p>
            {r.choices.map((c) => (
              <button type="button" key={c.label} onClick={pick(c.run)}>
                {c.label}
              </button>
            ))}
            {r.undo && (
              <button type="button" onClick={r.undo}>
                Undo that
              </button>
            )}
            <button type="button" className="shut" onClick={actions.dismiss}>
              Close
            </button>
          </div>
        ) : r && !(s.panel && r.tone !== "bad") ? (
          <div className={cx("ans", r.tone)}>
            <p role={r.tone === "bad" ? "alert" : undefined}>
              {r.text}
              {s.gen.note && s.gen.source === "rules" && s.gen.note !== r.text ? (
                <small> {s.gen.note}</small>
              ) : null}
            </p>
            {r.undo && (
              <button type="button" onClick={r.undo}>
                Undo
              </button>
            )}
            <button type="button" onClick={actions.dismiss}>
              Close
            </button>
          </div>
        ) : tips.length ? (
          <div className="ideas">
            <p>For example</p>
            {tips.map((t) => (
              <button
                type="button"
                key={t}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  box.current?.blur();
                  void actions.ask(t);
                }}
              >
                {t}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label className="sr" htmlFor="say">
          Tell Cuegrade what you want
        </label>
        <div className="grow">
          <div className="ink" aria-hidden="true">
            {parts}
            {"​"}
          </div>
          <textarea
            id="say"
            ref={box}
            rows={1}
            maxLength={600}
            spellCheck={false}
            autoComplete="off"
            value={text}
            placeholder={v ? "Tell Cuegrade what you want" : "Gameplay with my mic, but not my call"}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
              if (e.key === "Escape") box.current?.blur();
            }}
          />
        </div>
        <button className="send" aria-label="Send" disabled={!text.trim() || busy}>
          {Icon.send}
        </button>
      </form>
    </div>
  );
}
