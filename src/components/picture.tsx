"use client";
/** The picture: one tall block per source. Lit means a recording has it, dark means it doesn't, an outline means it is set but unproven. */
import { Renderer } from "@openuidev/react-lang";
import { unclear } from "@/engine/names";
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { Receipt, TrackNo } from "@/domain/schemas";
import { library } from "@/openui/library";
import { actions, session, useStore, useView } from "@/state/store";
import { player, usePlayer } from "@/state/player";
import { sampleOf } from "@/state/sample";
import { describe, instruct, spans, type Block, type View } from "@/state/view";
import { Cell, SoundButtons, rowName } from "./panels";
import { cx } from "./ui";
import { Who } from "./who";

const phone = () => innerWidth <= 760;
/** What the painter needs to know about one block, refreshed on every render. */
interface Draw {
  id: string;
  text: string;
  w: string;
  slim: boolean;
  big: boolean;
  panel: boolean;
  live: boolean;
  /** The block's own colour and whether it is going into the recording, for the bars that follow OBS's meters. */
  hue: string;
  keep: boolean;
  rows: { track: TrackNo; lit: boolean; url: string | null; wave: [number, number][] | null; dur: number }[];
  span: [number, number] | null;
  start: number;
}

function GeneratedPanel({ about }: { about: string | null }) {
  const s = useStore(),
    box = useRef<HTMLDivElement>(null),
    key = s.panelKey;
  useEffect(() => {
    if (!phone())
      // In a row of choices, start on the one that's selected, so the ring doesn't look like the answer.
      [...(box.current?.querySelectorAll<HTMLElement>("button, input") ?? [])]
        .find((e) => !e.matches(":disabled, [type=radio]:not(:checked)") && e.offsetParent)
        ?.focus({ preventScroll: true });
  }, [key]);
  return (
    <div className="pan" ref={box} key={key}>
      <Renderer
        library={library}
        response={s.gen.program}
        isStreaming={s.gen.status === "working"}
        onError={(e) => {
          if (e.length && s.gen.status === "ready") console.error("panel", e);
        }}
      />
      <SoundButtons about={about} />
      <button className="link" onClick={actions.closePanel}>
        Close
      </button>
    </div>
  );
}

/** What a block offers to do about itself. One thing at most. */
function Act({ b, v }: { b: Block; v: View }) {
  const s = useStore(),
    copy = sampleOf(s.sampleId)?.copy,
    off = !!s.busy;
  if (b.state === "off") {
    const f = b.fix!,
      story =
        copy && v.latest && b.status !== "Not set up the way you want"
          ? b.want === "in"
            ? copy.missingNote
            : copy.leakNote
          : null;
    if (f.choice)
      return (
        <>
          <p>{story ?? b.why}</p>
          <button
            className="b"
            onClick={() =>
              actions.show({
                panel: {
                  title: copy?.fixTitle ?? `You hear ${b.name}. OBS doesn’t.`,
                  about: b.id,
                  controls: [
                    ["Why", b.id],
                    ["FixRoute", b.id],
                  ],
                },
              })
            }
          >
            {s.mode === "imported" ? "How to put" : "Put"} {b.name} back
          </button>
        </>
      );
    if (!f.operations.length)
      return (
        <>
          <p>
            {f.manual[0]?.message ?? b.why} {f.manual[0]?.manualSteps}
          </p>
          {s.mode === "live-obs" && (
            <button className="b q" onClick={() => void actions.refresh()}>
              I’ve changed it
            </button>
          )}
        </>
      );
    const what = f.operations.map((o) =>
      s.mode === "imported" ? instruct(o, b.source.obsName ?? b.name) : describe(o, b.name),
    );
    return (
      <>
        <p>{story ?? b.why}</p>
        {s.mode === "imported" ? (
          <p className="op">To fix it in OBS: {what.join(". ")}.</p>
        ) : (
          <>
            <button className="b" disabled={off} onClick={() => void actions.fix(b.id)}>
              {b.status === "Not set up the way you want"
                ? "Set it up"
                : b.want === "in"
                  ? `Put ${b.name} back`
                  : "Take it off"}
            </button>
            <p className="op">{what.join(". ")}.</p>
          </>
        )}
      </>
    );
  }
  if (b.state === "failed" || b.state === "unsure") return <p>{b.why}</p>;
  if (b.state === "free")
    return (
      <button className="b q" onClick={() => actions.toggleWant(b.id)}>
        Include it
      </button>
    );
  if (v.quiet?.sourceId === b.id) {
    const o = v.blocks.find((x) => x.id === v.quiet!.otherId)!;
    return (
      <>
        <p>
          {Math.round(v.quiet.gapDb)} dB quieter than {o.name}.
        </p>
        {s.mode !== "imported" && (
          <button
            className="b"
            onClick={() =>
              actions.show({
                panel: {
                  title: `${b.name} is getting lost.`,
                  about: b.id,
                  controls: [["Level", b.id, o.id]],
                },
              })
            }
          >
            Level it
          </button>
        )}
      </>
    );
  }
  const was = v.before?.snapshot.sources.find((x) => x.id === b.id)?.volumeDb ?? null;
  if (v.proven && s.ab === "after" && was !== null && was !== b.source.volumeDb && !b.source.tone?.on)
    return (
      <button
        className="b q"
        onClick={() =>
          actions.show({
            panel: {
              title: `Make ${b.name} sound right.`,
              about: b.id,
              controls: [["Tone", b.id, 5, 0, -4]],
            },
          })
        }
      >
        Change the tone
      </button>
    );
  return null;
}

/** What's on screen while a check runs, live or replayed. */
export function stageOf(
  s: ReturnType<typeof useStore.getState>,
): { id: string | null; ready: boolean; speak: boolean; left: number | null; done: string[] } | null {
  if (s.replay) {
    const o = s.order,
      i = s.replay.step;
    return { id: o[i] ?? null, ready: false, speak: false, left: null, done: o.slice(0, Math.max(0, i)) };
  }
  if (!s.run) return null;
  const c = s.run.cues,
    on = s.run.phase === "cue" || s.run.phase === "get-ready";
  return {
    id: on ? (c[s.run.current]?.sourceId ?? null) : null,
    ready: s.run.phase === "get-ready",
    speak: c[s.run.current]?.method === "speak",
    left: on ? s.run.phaseEndsInSec : null,
    done: c.slice(0, on ? s.run.current : s.run.current + 1).map((x) => x.sourceId),
  };
}

export function Picture({ hot }: { hot: string[] }) {
  const s = useStore(),
    v = useView()!,
    pl = usePlayer(),
    pic = useRef<HTMLDivElement>(null),
    draws = useRef<Draw[]>([]),
    wake = useRef(0);
  const st = stageOf(s),
    panel = !st && s.panel ? s.panel : null,
    who = !st && !panel && v.blocks.some((b) => b.id === s.who) ? s.who : null,
    inside = who ?? (panel?.about && v.blocks.some((b) => b.id === panel.about) ? panel.about : null),
    tracks = s.tracks && !st && !panel,
    rows = tracks ? v.rows : [v.mix],
    row = s.row && v.rows.includes(s.row) ? s.row : v.mix;
  const heardIn = (r: Receipt | null | undefined, id: string) =>
      !!r?.measurements.some((m) => m.sourceId === id && m.track === v.mix && m.signal === "present"),
    span = v.shown ? spans(v.shown) : {};
  const data = v.blocks.map((b): Draw => {
    const me = st?.id === b.id,
      slim = st ? !!st.id && !me : !!inside && b.id !== inside,
      from = s.replay && me ? s.replay.playing : v.shown;
    return {
      id: b.id,
      text: me
        ? st!.ready
          ? `${b.name}, get ready.`
          : st!.speak || s.replay
            ? `${b.name}, go.`
            : b.name
        : b.name,
      w: b.hue[1],
      slim,
      big: me,
      panel: inside === b.id,
      live: me,
      hue: b.hue[0],
      keep: b.want === "in",
      rows: rows.map((t) => {
        const a = from?.assets.find((x) => x.track === t);
        return {
          track: t,
          lit: st
            ? me
              ? !!s.run || !!s.replay?.playing
              : !!s.replay && st.done.includes(b.id) && heardIn(s.replay.receipt, b.id)
            : b.looks[t] === "lit",
          url: a?.url ?? null,
          wave: !st || (me && s.replay?.playing) ? (a?.waveform ?? null) : null,
          dur: from?.durationSec ?? 1,
        };
      }),
      span: (from && me ? spans(from) : span)[b.id] ?? null,
      start: from?.windows.find((w) => w.sourceId === b.id)?.startSec ?? 0,
    };
  });
  useLayoutEffect(() => {
    draws.current = data;
    wake.current = performance.now() + 1100;
  });
  useEffect(() => {
    const ruler = document.createElement("span"),
      m: Record<string, [number, number]> = {};
    ruler.className = "ruler";
    pic.current!.append(ruler);
    const size = (t: string) =>
      (m[t] ??= [62, 125].map((w) => {
        ruler.textContent = t;
        ruler.style.fontStretch = `${w}%`;
        return ruler.offsetWidth / 100;
      }) as [number, number]);
    const again = () => {
      for (const k in m) delete m[k];
      wake.current = performance.now() + 1100;
    };
    void document.fonts.ready.then(again);
    addEventListener("resize", again);
    let frame = 0,
      raf = requestAnimationFrame(function loop() {
        raf = requestAnimationFrame(loop);
        const now = useStore.getState();
        if (!pic.current) return;
        const asleep = performance.now() > wake.current && !usePlayer.getState().playing && !now.run;
        // Level bars move on their own, so an otherwise still picture is only repainted, never re-fitted.
        const moving = asleep && !now.panel && session.levelsFlowing;
        if (asleep && !moving) return;
        if (moving && frame++ & 1) return;
        for (const d of draws.current) {
          const e = pic.current.querySelector<HTMLElement>(`[data-id="${CSS.escape(d.id)}"]`);
          if (!e) continue;
          if (!moving) fit(e, d, now.tracks && !d.live && !now.panel, size(d.text));
          e.querySelectorAll("canvas").forEach(
            (c, i) =>
              d.rows[i] &&
              paint(
                c,
                d,
                d.rows[i]!,
                now.tracks && !now.panel && !d.live,
                e.querySelector<HTMLElement>(".act")?.offsetTop ?? e.clientHeight,
              ),
          );
        }
      });
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", again);
      ruler.remove();
    };
  }, []);
  const listen = (t: TrackNo) => {
    const a = v.shown?.assets.find((x) => x.track === t);
    actions.setRow(t);
    if (!a) return;
    if (pl.playing && pl.url === a.url) player.pause();
    else
      void player.load(
        a.url,
        pl.url && pl.time > 0.1 && v.shown && pl.time < v.shown.durationSec - 0.3
          ? pl.time
          : (v.shown!.windows[0]?.startSec ?? 0),
        true,
      );
  };
  const ph = typeof window !== "undefined" && phone(),
    n = v.blocks.length;
  return (
    <div className={cx("pic", tracks && "tracks", n > 5 && "many", n > 12 && "lots")} ref={pic}>
      {tracks && (
        <div className="rows">
          {v.rows.map((t) => {
            const has = v.shown?.assets.some((a) => a.track === t);
            return (
              <div key={t}>
                <button aria-pressed={row === t} disabled={!has} onClick={() => listen(t)}>
                  <span>
                    <span className="sr">Listen to </span>
                    {rowName(v, t)} <small>{has ? `Track ${t}` : `Track ${t}, no recording yet`}</small>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      {v.blocks.map((b, i) => {
        const d = data[i]!,
          me = d.live,
          open = inside === b.id,
          dark = st ? !d.rows[0]!.lit : b.looks[row] !== "lit",
          aside = !st && !panel && !who && dark && b.want === "out" && b.state === "met",
          busy = b.state === "off" || b.state === "failed" || v.quiet?.sourceId === b.id;
        const grow = st?.id
          ? me
            ? 1
            : 0.025
          : inside
            ? open
              ? n > 4
                ? 5
                : 4
              : 0.5
            : aside
              ? ph
                ? 0.6
                : s.tracks
                  ? 0.5
                  : 0.42
              : ph && busy && !tracks
                ? 1.7
                : 1;
        return (
          <section
            key={b.id}
            data-id={b.id}
            aria-label={b.name}
            className={cx(
              "v",
              dark && "dark",
              open && "open-panel",
              d.slim && "slim",
              hot.includes(b.id) && "hot",
            )}
            style={{ "--c": b.hue[0], "--w": b.hue[1], flexGrow: grow } as CSSProperties}
          >
            {rows.map((t, j) => (
              <div
                key={t}
                className={cx(
                  "cell",
                  d.rows[j]!.lit && "lit",
                  (st ? !!s.run && st.done.includes(b.id) : b.looks[t] === "set") && "set",
                )}
              >
                <canvas aria-hidden="true" />
                {tracks && <Cell id={b.id} track={t} />}
              </div>
            ))}
            <div className="over">
              <h2 className="nm" title={b.name}>
                {d.text}
              </h2>
              <span className="st">
                {st
                  ? me
                    ? s.replay
                      ? s.replay.playing
                        ? "Everything else stays quiet"
                        : "Playing, but not on this recording"
                      : st.ready
                        ? `Starts in ${Math.ceil(st.left ?? 0)}`
                        : st.speak
                          ? `Keep talking, ${Math.ceil(st.left ?? 0)} to go`
                          : "Plays by itself. Everything else stays quiet"
                    : ""
                  : b.status}
              </span>
              {!st && !inside && !panel && !tracks && s.mode !== "fixture" && (
                <button
                  className={cx("who", unclear(b.source) && "ask")}
                  onClick={() => actions.askWho(b.id)}
                >
                  {unclear(b.source) ? (
                    <>
                      Who is this? <span className="sr">{b.name}</span>
                    </>
                  ) : b.source.obsName ? (
                    <>
                      {b.source.obsName} in OBS<span className="sr">. Rename {b.name}</span>
                    </>
                  ) : (
                    <>
                      Rename <span className="sr">{b.name}</span>
                    </>
                  )}
                </button>
              )}
              {!st && (open || (!panel && !who && !tracks)) && (
                <div className="act">
                  {who === b.id ? (
                    <Who key={b.id} b={b} />
                  ) : open ? (
                    <GeneratedPanel about={b.id} />
                  ) : (
                    <Act b={b} v={v} />
                  )}
                </div>
              )}
            </div>
          </section>
        );
      })}
      {panel && !inside && (
        <div className="sheet">
          <GeneratedPanel about={null} />
        </div>
      )}
    </div>
  );
}

/** Stretches a name to fill its block: wider first, then smaller. */
function fit(e: HTMLElement, d: Draw, tracks: boolean, [a, b]: [number, number]) {
  const nm = e.querySelector<HTMLElement>(".nm")!,
    W = e.clientWidth,
    H = e.clientHeight,
    ph = phone(),
    max = d.big
      ? Math.min(H * 0.36, 230)
      : tracks
        ? ph
          ? 19
          : 30
        : ph
          ? Math.min(34, H * 0.4)
          : Math.min(96, H * (d.panel ? 0.1 : 0.17)),
    w = Math.max(10, nm.clientWidth * (ph && !d.slim && !d.big && !tracks && !d.panel ? 0.5 : 1) - 2);
  let s = Math.max(8, max),
    x = 125;
  if (b * s > w) {
    x = 62 + (63 * (w / s - a)) / (b - a);
    if (x < 62) {
      x = 62;
      s = Math.max(d.slim ? 8 : 17, w / a);
    }
  }
  nm.style.opacity = d.slim && ((W < 60 && !ph) || H < 40) ? "0" : "1";
  nm.style.fontSize = `${s.toFixed(1)}px`;
  nm.style.fontStretch = `${x.toFixed(1)}%`;
}
/** About -2 dB on the 60 dB scale the level bars use, where a signal is about to clip. */
const HOT = 0.97,
  PEAK_FALL_PER_SEC = 0.22,
  peaks = new Map<string, { v: number; at: number }>();
/** The loudest recent level for a source, falling slowly so a short peak stays readable. */
function holdPeak(id: string, trace: number[]): number {
  const now = performance.now(),
    last = peaks.get(id),
    fallen = last ? Math.max(0, last.v - ((now - last.at) / 1000) * PEAK_FALL_PER_SEC) : 0,
    v = Math.max(fallen, ...trace);
  peaks.set(id, { v, at: now });
  return v;
}
/** Real levels only: the stored waveform of a recording, or OBS's input meter while one is being made. */
function paint(cv: HTMLCanvasElement, d: Draw, r: Draw["rows"][number], tracks: boolean, floor: number) {
  const W = cv.clientWidth,
    H = cv.clientHeight;
  if (W < 4 || H < 4) return;
  const k = Math.min(2, devicePixelRatio || 1),
    pw = Math.round(W * k),
    ph = Math.round(H * k);
  if (cv.width !== pw || cv.height !== ph) {
    cv.width = pw;
    cv.height = ph;
  }
  const c = cv.getContext("2d")!;
  c.setTransform(k, 0, 0, k, 0, 0);
  c.clearRect(0, 0, W, H);
  if (d.panel) return;
  const small = phone(),
    s = useStore.getState(),
    p = usePlayer.getState(),
    step = W > 700 ? 11 : W > 300 ? 8 : 6,
    bar = step - 3,
    side = tracks && small ? 8 : small ? 16 : 24,
    left = small && !tracks && !d.live ? W * 0.52 : side,
    end = tracks && !small && !d.slim ? 84 : side,
    n = Math.floor((W - left - end) / step);
  if (n < 2) return;
  const short = !d.live && !tracks && !small && H < 480,
    cy = H * (d.live ? 0.7 : tracks ? (small ? 0.47 : 0.62) : small ? 0.5 : short ? 0.44 : 0.53),
    amp = d.live
      ? H * 0.24
      : tracks
        ? H * (small ? 0.15 : 0.27)
        : small
          ? H * 0.36
          : Math.max(8, Math.min(H * (short ? 0.14 : 0.21), floor - cy - 12)),
    uuid = s.snapshot?.sources.find((x) => x.id === d.id)?.obsUuid,
    live =
      d.live && s.run
        ? session.run?.trace(d.id, 3.2, n)
        : !d.live && !d.span && !s.run && uuid && session.levelsFlowing
          ? session.levelTrace(uuid, 3.2, n)
          : null,
    t = p.time,
    on =
      !!r.url && p.url === r.url && !!d.span && t >= d.span[0] && t < d.span[1] && (p.playing || t > d.start),
    peak = (from: number, to: number) => {
      const w = r.wave;
      if (!w || from < 0) return 0;
      let m = 0;
      const a = Math.floor((from / r.dur) * w.length),
        b = Math.max(a + 1, Math.ceil((to / r.dur) * w.length));
      for (let i = a; i < b && i < w.length; i++) m = Math.max(m, w[i]![1], -w[i]![0]);
      return m;
    };
  const idle = !!live && !d.live,
    cap = idle ? holdPeak(d.id, live!) : 0;
  c.fillStyle = r.lit ? d.w : "#59616e";
  for (let i = 0; i < n; i++) {
    let v = 0,
      past = true;
    if (live) v = live[i] ?? 0;
    else if (d.span) {
      const [a, b] = d.live ? [t - 3.2, t] : d.span,
        x = a + (i / n) * (b - a),
        e = x + (b - a) / n;
      if (!d.live || x >= d.start - 0.1) v = peak(x, e);
      past = x <= t;
    }
    const h = Math.max(1.5, Math.min(1, v ** 0.8) * amp);
    c.globalAlpha = h < 2 ? 0.45 : on && !d.live ? (past ? 1 : 0.45) : 1;
    if (idle) {
      // Colour says where the sound goes: the block's own colour when it is recorded, a quiet grey when it is kept out, red near clipping.
      c.fillStyle = v > HOT ? "#ff5a4d" : d.keep ? d.hue : "#8a93a3";
      if (h >= 2) c.globalAlpha = (d.keep ? 0.62 : 0.32) + 0.38 * Math.min(1, v);
    }
    c.beginPath();
    c.roundRect(left + i * step, cy - h, bar, h * 2, Math.min(bar / 2, h));
    c.fill();
  }
  c.globalAlpha = 1;
  if (idle && cap > 0.04) {
    // The loudest moment of the last few seconds, falling slowly so a brief peak can still be read.
    const y = Math.min(1, cap ** 0.8) * amp;
    c.strokeStyle = cap > HOT ? "#ff5a4d" : d.keep ? d.hue : "#8a93a3";
    c.globalAlpha = 0.55;
    c.lineWidth = 2;
    c.setLineDash([3, 7]);
    for (const dy of [-y, y]) {
      c.beginPath();
      c.moveTo(left, cy + dy);
      c.lineTo(left + n * step - (step - bar), cy + dy);
      c.stroke();
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
  }
  if (on && !d.live) {
    c.fillStyle = "#fff";
    c.fillRect(
      left + ((t - d.span![0]) / (d.span![1] - d.span![0])) * (W - left - end),
      cy - amp * 1.15,
      2,
      amp * 2.3,
    );
  }
}
