"use client";
import { useRef, useState, type ReactNode } from "react";
import type { AudioSource } from "@/domain/schemas";
import { huesFor, mentions } from "@/engine/names";
import { ideas } from "@/openui/standard";
import { recordedFor, sameWords } from "@/state/sample";
import { actions, currentScene, followable, useStore, useView } from "@/state/store";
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
const SHOWS = [/^Why is/, /sound warmer$/, /too quiet$/];
/** One box for everything. Names light up as they are typed, in the colour of their block. */
export function Talk({ onHot }: { onHot: (ids: string[]) => void }) {
  const s = useStore(),
    v = useView(),
    box = useRef<HTMLTextAreaElement>(null),
    root = useRef<HTMLDivElement>(null),
    [text, setText] = useState(""),
    [focus, setFocus] = useState(false),
    [seen, setSeen] = useState<unknown>(null),
    // What was asked in this sample, so the hint moves on to something new.
    [asked, setAsked] = useState<{ sample: string | null; said: string[] }>({ sample: null, said: [] });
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
  // In a sample, requests with a recorded model answer for exactly this setup come first, the most visual
  // leading, and the box names the best of them.
  const sample = s.mode === "fixture" && !!s.snapshot,
    recorded = sample ? recordedFor(s.snapshot!.configHash) : [],
    ranked = [...new Set([...SHOWS.flatMap((x) => recorded.filter((t) => x.test(t))), ...recorded])].filter(
      followable,
    ),
    all = !v
      ? FIRST
      : focus
        ? [...new Set([...ranked, ...ideas(currentScene())])].filter(followable).slice(0, 4)
        : [],
    said = asked.sample === s.sampleId ? asked.said : [],
    hint = ranked.find((t) => SHOWS.some((x) => x.test(t)) && !said.some((x) => sameWords(x, t)));
  const ask = (t: string) => {
    setAsked({ sample: s.sampleId, said: [...said, t] });
    void actions.ask(t);
  };
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    hot("", false);
    ask(t);
  };
  // While a block is waiting for its button, ideas would sit on top of that button.
  // A plain note that was already there when you clicked into the box steps aside, and is back when you
  // leave it. An answer that arrives while you're in the box always shows.
  const tips =
    focus &&
    !text &&
    !s.panel &&
    !busy &&
    !v?.off.length &&
    (!r || (r === seen && !r.choices && r.tone !== "bad"))
      ? all
      : [];
  // With nothing else to say, a few requests sit in the bar, never over a block.
  const tries =
    v && !r && !s.panel && !busy && !tips.length && !s.busy
      ? [...new Set([...ranked, ...ideas(currentScene())])]
          .filter((t) => followable(t) && !said.some((x) => sameWords(x, t)))
          .slice(0, 3)
      : [];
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
                  ask(t);
                }}
              >
                {t}
              </button>
            ))}
          </div>
        ) : tries.length ? (
          <div className="ans tries">
            <span>Try</span>
            {tries.map((t) => (
              <button type="button" key={t} onClick={() => ask(t)}>
                {t}
              </button>
            ))}
          </div>
        ) : r?.choices && r.choices.length > 1 ? (
          // Guesses sit in the bar as buttons, like the requests to try, so they never cover a block.
          <div className="ans pick">
            <p>
              {r.text}
              {s.gen.note && s.gen.source === "rules" ? <small> {s.gen.note}</small> : null}
            </p>
            <div className="opts">
              {r.choices.map((c) => (
                <button type="button" className="c" key={c.label} onClick={pick(c.run)}>
                  {c.label}
                </button>
              ))}
              {r.undo && (
                <button type="button" onClick={r.undo}>
                  Undo that
                </button>
              )}
              <button type="button" onClick={actions.dismiss}>
                Close
              </button>
            </div>
          </div>
        ) : r && !(s.panel && r.tone !== "bad") ? (
          <div className={cx("ans", r.tone)}>
            <p role={r.tone === "bad" ? "alert" : undefined}>
              {r.text}
              {s.gen.note && s.gen.source === "rules" && s.gen.note !== r.text ? (
                <small> {s.gen.note}</small>
              ) : null}
            </p>
            {/* One way on sits in the bar, like any reply, so it never covers a block. */}
            {r.choices?.map((c) => (
              <button type="button" key={c.label} onClick={pick(c.run)}>
                {c.label}
              </button>
            ))}
            {r.undo && (
              <button type="button" onClick={r.undo}>
                Undo
              </button>
            )}
            <button type="button" onClick={actions.dismiss}>
              Close
            </button>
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
            onFocus={() => setSeen(r)}
            rows={1}
            maxLength={600}
            spellCheck={false}
            autoComplete="off"
            value={text}
            placeholder={
              hint ? `Try “${hint}”` : v ? "Tell Cuegrade what you want" : "My mic and game, not my call"
            }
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
