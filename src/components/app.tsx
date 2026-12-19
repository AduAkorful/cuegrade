"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DEMO, RUN_LOCALLY } from "@/demo";
import { HUES } from "@/engine/names";
import { observed } from "@/engine/wishes";
import { actions, session, useStore, useView } from "@/state/store";
import { player, usePlayer } from "@/state/player";
import { SAMPLES, sampleOf } from "@/state/sample";
import { headline, type Block, type View, fixable } from "@/state/view";
import { Dialogs } from "./dialogs";
import { Headline } from "./motion";
import { Picture } from "./picture";
import { Talk } from "./talk";
import { Program, useCode } from "./program";
import { Icon, cx } from "./ui";

const joined = (x: ReactNode[]) => x.flatMap((n, i) => (i ? [i === x.length - 1 ? " and " : ", ", n] : [n]));
/** A long list of names stops being a sentence; the blocks below name every source. */
const SHOWN = 8,
  few = <T,>(a: T[]) => (a.length > SHOWN + 2 ? a.slice(0, SHOWN) : a);
function Wish({ v }: { v: View }) {
  const s = useStore(),
    list = (a: Block[]) =>
      few(a).length < a.length ? (
        <>
          {few(a).flatMap((b, i) => [i ? ", " : "", word(b)])} and {a.length - few(a).length} more
        </>
      ) : (
        joined(a.map(word))
      ),
    word = (b: Block) => (
      <button
        key={b.id}
        className="w"
        style={{ "--c": b.hue[0] } as CSSProperties}
        onClick={() => actions.toggleWant(b.id)}
        title={b.want === "in" ? `Leave ${b.name} out` : `Include ${b.name}`}
      >
        {b.name}
      </button>
    );
  const on = v.blocks.filter((b) => b.want === "in"),
    out = v.blocks.filter((b) => b.want === "out"),
    alone = v.solo.map((x) => v.blocks.find((b) => b.id === x.sourceId)?.name).filter(Boolean),
    draft = s.assertions.length > 0 && s.assertions.every(observed);
  if (!v.blocks.length) return <span>Add a source in OBS, then refresh.</span>;
  return (
    <span>
      {draft ? (s.snapshot?.recording.selectedTracks ? "OBS now records " : "OBS now sends ") : "Record "}
      {on.length ? list(on) : "nobody"}{" "}
      <button className="w" aria-pressed={s.tracks} onClick={actions.toggleTracks}>
        {alone.length ? (
          <>in one mix, plus {alone.length > 2 ? `${alone.length} tracks` : alone.join(" and ")} alone</>
        ) : (
          "in one mix"
        )}
      </button>
      {out.length ? <>, without {list(out)}</> : null}.{draft ? " Click a name to change it." : ""}
    </span>
  );
}
const PHASE: Record<string, string> = {
  "waiting-record": "Press Start Recording in OBS.",
  baseline: "Recording in OBS. Quiet, please.",
  "get-ready": "Recording in OBS",
  cue: "Recording in OBS",
  stopping: "Finishing the recording.",
  "waiting-stop": "Press Stop Recording in OBS.",
  "need-file": "Open the recording.",
  analyzing: "Listening back to every track.",
};

function Running() {
  const s = useStore(),
    r = s.run;
  if (!r || (r.phase !== "need-file" && r.phase !== "error")) return null;
  if (r.phase === "error")
    return (
      <div className="sheet">
        <div className="pan">
          <p role="alert">{r.error?.message}</p>
          <div className="bs">
            <button
              className="b"
              onClick={() => {
                actions.stopCheck();
                actions.open("check");
              }}
            >
              Try again
            </button>
            <button className="b q" onClick={actions.stopCheck}>
              Close
            </button>
          </div>
        </div>
      </div>
    );
  return (
    <div className="sheet">
      <div className="pan">
        <p>
          OBS saved it as <b>{r.wantFile?.name}</b>. It stays on this computer.
        </p>
        {r.wantFile?.problem && <p role="alert">{r.wantFile.problem}</p>}
        <label className="b file">
          Open {r.wantFile?.name}
          <input
            type="file"
            className="sr"
            accept=".mkv,.mp4,.mov,video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) session.run?.provide(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
    </div>
  );
}

function Foot({ v }: { v: View }) {
  const s = useStore(),
    p = usePlayer(),
    run = s.run || s.replay,
    row = s.row && v.rows.includes(s.row) ? s.row : v.mix,
    a = v.shown?.assets.find((x) => x.track === row) ?? v.shown?.assets[0],
    on = p.playing && !!a && p.url === a.url,
    first = v.shown?.windows[0]?.startSec ?? 0;
  const play = () => {
    if (!a) return;
    actions.setHeard();
    if (on) return player.pause();
    void player.load(
      a.url,
      p.url && p.time > first && p.time < v.shown!.durationSec - 0.3 ? p.time : first,
      true,
    );
  };
  const ab = (x: "before" | "after") => {
    const was = p.playing;
    actions.setAb(x);
    const r = x === "before" ? v.before : v.latest,
      b = r?.assets.find((y) => y.track === row) ?? r?.assets[0];
    if (was && b) void player.load(b.url, Math.min(p.time, r!.durationSec - 0.5), true);
  };
  if (run)
    return (
      <button className="b q" onClick={actions.stopCheck}>
        Stop the check
      </button>
    );
  return (
    <div className="fl">
      {a && (
        <button className="pl" onClick={play} aria-label={on ? "Pause" : "Play the recording"}>
          {on ? Icon.pause : Icon.play}
        </button>
      )}
      {p.error ? (
        <span role="alert">{p.error}</span>
      ) : v.before ? (
        <div className="ab" role="group" aria-label="Compare recordings">
          <button aria-pressed={s.ab === "before"} onClick={() => ab("before")}>
            Before
          </button>
          <button aria-pressed={s.ab === "after"} onClick={() => ab("after")}>
            After
          </button>
        </div>
      ) : a && !s.heard ? (
        <span>Hear the recording</span>
      ) : null}
    </div>
  );
}
function Next({ v }: { v: View }) {
  const s = useStore();
  if (s.run || s.replay || s.panel) return null;
  const saved = s.suites.find((x) => x.id === s.suiteId),
    same =
      saved &&
      saved.receipt?.id === v.latest?.id &&
      JSON.stringify(saved.assertions) === JSON.stringify(s.assertions);
  if (s.mode === "live-obs" && s.stale)
    return (
      <button className="b" onClick={() => actions.open("connect")}>
        Reconnect OBS
      </button>
    );
  if (s.mode === "imported" && !v.proven)
    return (
      <button
        className={cx("b", v.off.length > 0 && "q")}
        onClick={() => actions.open("manual")}
        disabled={!s.assertions.length}
      >
        Check a recording
      </button>
    );
  if (s.mode === "live-obs" && !s.tracks && fixable(v).length)
    return (
      <button className="b" disabled={!!s.busy} onClick={() => void actions.fixAll()}>
        {v.off.length === 1
          ? "Fix it"
          : fixable(v).length === v.off.length
            ? "Fix all"
            : `Fix ${fixable(v).length}`}{" "}
        in OBS
      </button>
    );
  if (!v.blocks.length) return null;
  if (v.off.length)
    return s.tracks ? (
      <button className="b" onClick={actions.toggleTracks}>
        Fix {v.off.length} {v.off.length > 1 ? "things" : "thing"}
      </button>
    ) : (
      <span>
        {v.off.length} {v.off.length > 1 ? "things" : "thing"} to fix
      </span>
    );
  if (v.proven)
    return (
      <button className={cx("b", v.quiet && "q")} disabled={same} onClick={() => actions.open("save")}>
        {same ? "Saved" : "Save this check"}
      </button>
    );
  return (
    <button
      className="b"
      disabled={!v.canCheck || !!s.busy}
      onClick={() => (s.mode === "fixture" ? void actions.record() : actions.open("check"))}
    >
      {v.asked ? "Record a check" : "That’s right, record a check"}
    </button>
  );
}

function Start() {
  const s = useStore();
  const hue = (n: string) =>
    HUES[{ Host: 0, Mic: 0, Guest: 1, Music: 2, Talkback: 3, Game: 4, Discord: 5 }[n] ?? 0]![0];
  return (
    <section id="start" aria-label="Ways to begin">
      {SAMPLES.map((e) => (
        <button className="smp" key={e.id} onClick={() => void actions.openSample(e.id)}>
          <span className="mini" aria-hidden="true">
            {e.rows.map(([n, t]) => (
              <i
                key={n}
                className={e.id === "interview" ? (n === "Guest" ? "no" : "") : n === "Game" ? "no" : ""}
                data-want={t}
                style={{ "--c": hue(n) } as CSSProperties}
              >
                {n}
              </i>
            ))}
          </span>
          <span>
            <strong>
              {e.title}
              <em>Sample</em>
            </strong>
            {e.detail}
          </span>
        </button>
      ))}
      <div className="smp own">
        <button className="mini" onClick={() => actions.open("connect")}>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} aria-hidden="true" />
          ))}
          <span className="b">{DEMO ? "Use my OBS" : "Connect OBS"}</span>
        </button>
        <span>
          <strong>My own OBS</strong>
          {DEMO
            ? "Run Cuegrade on your computer to check your own setup."
            : "A block for each of your sources."}{" "}
          Or{" "}
          <button className="link" onClick={() => actions.open("import")}>
            import a setup
          </button>
        </span>
      </div>
      {s.suites.length > 0 && (
        <div className="saved">
          <h2>Saved checks</h2>
          <ul>
            {s.suites.map((x) => (
              <li key={x.id}>
                <button className="link" onClick={() => actions.openSaved(x.id)}>
                  {x.title}
                </button>{" "}
                <span>
                  {new Date(x.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                  {x.receipt ? ", passed" : ", not proven"}
                </span>
                <button
                  className="icon"
                  aria-label={`Delete ${x.title}`}
                  onClick={() => actions.deleteSaved(x.id)}
                >
                  {Icon.close}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function App() {
  const s = useStore(),
    v = useView(),
    [hot, setHot] = useState<string[]>([]),
    top = useRef<HTMLHeadingElement>(null),
    open = !s.snapshot || !v,
    e = sampleOf(s.sampleId),
    running = !!(s.run || s.replay),
    live = s.mode === "live-obs";
  useEffect(() => {
    void actions.boot();
  }, []);
  useEffect(() => {
    if (!live || running || s.stale) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void actions.refresh(true);
    }, 5000);
    return () => clearInterval(t);
  }, [live, running, s.stale]);
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      const now = useStore.getState();
      // The program view takes the first Escape for itself, and goes back to the answer.
      if (ev.key !== "Escape" || now.dialog || useCode.getState()) return;
      if (now.panel) actions.closePanel();
      else if (now.who) actions.askWho(null);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    if (!s.mode) return;
    scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  }, [s.mode, s.sampleId]);
  useEffect(() => {
    if (!s.run || ["results", "error", "cancelled"].includes(s.run.phase)) return;
    const f = (ev: BeforeUnloadEvent) => ev.preventDefault();
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, [s.run]);
  if (!s.ready)
    return (
      <main id="app" className="open">
        <h1 className="sr">Cuegrade</h1>
      </main>
    );
  const title = s.replay
    ? s.replay.step < 0
      ? "A check recorded in OBS"
      : "Playing the check"
    : s.run
      ? s.run.phase === "error"
        ? "The check didn’t finish."
        : (PHASE[s.run.phase] ?? "Recording in OBS")
      : s.panel
        ? s.panel.title
        : v
          ? headline(v, s, e)
          : "What are you recording?";
  return (
    <>
      <main
        id="app"
        className={cx(
          open && "open",
          running && "run",
          !!s.run && ["baseline", "get-ready", "cue"].includes(s.run.phase) && "rec",
          !!s.panel && !running && "asking",
        )}
      >
        <header className="head">
          <span className="brand">cuegrade.</span>
          <nav className="src">
            {open ? (
              <>
                {DEMO && (
                  <span className="sx">
                    Online demo with recorded samples.{" "}
                    <a className="link" href={RUN_LOCALLY} target="_blank" rel="noreferrer">
                      Run it yourself
                    </a>
                  </span>
                )}
                <button className="link" onClick={() => actions.open("about")}>
                  How it works
                </button>
              </>
            ) : (
              <>
                {s.replay ? (
                  <span>Shortened replay of a real recording</span>
                ) : (
                  <span className="sx">
                    {e
                      ? `${e.source}.`
                      : live
                        ? s.stale
                          ? "Not connected."
                          : `Connected to OBS${s.snapshot?.scene ? `, ${s.snapshot.scene}` : ""}.`
                        : "Imported setup."}
                  </span>
                )}
                {!running && (
                  <>
                    {live && !s.stale && (
                      <button className="link" onClick={() => void actions.refresh()}>
                        Refresh
                      </button>
                    )}
                    {v!.latest && (
                      <button className="link" onClick={() => actions.open("details")}>
                        Details
                      </button>
                    )}
                    <button
                      className="link"
                      onClick={() => (live ? void actions.disconnect() : actions.home())}
                    >
                      {live ? "Disconnect" : "Start over"}
                    </button>
                  </>
                )}
              </>
            )}
          </nav>
          <Headline
            top={top}
            text={title}
            asked={s.gen.status === "working" && !open && !running ? s.gen.request : null}
          />
          <div className="want">
            {open ? <span>Say it in your own words, or open a sample and fix it.</span> : <Wish v={v!} />}
          </div>
        </header>
        {open ? (
          <Start />
        ) : (
          <div className="stage">
            <Picture hot={hot} />
            <Running />
            <Program />
          </div>
        )}
        <footer className="foot">
          {!open && <Foot v={v!} />}
          {!running && <Talk onHot={setHot} />}
          {!open && (
            <div className="next">
              {v!.hidden > 0 || s.showAll ? (
                <button className="link" onClick={actions.toggleHidden}>
                  {s.showAll ? "Hide unused" : `+${v!.hidden} more`}
                </button>
              ) : null}
              <Next v={v!} />
            </div>
          )}
        </footer>
      </main>
      <Dialogs />
    </>
  );
}
