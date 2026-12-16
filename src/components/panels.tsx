"use client";
/** The controls a panel can be made of. Facts and numbers always come from the store, never from generated text. */
import { useEffect, type ReactNode } from "react";
import { create } from "zustand";
import type { Receipt, Tone, TrackNo } from "@/domain/schemas";
import { checkConfiguration } from "@/engine/routes";
import { compareLevel, gainRoom, levelOf } from "@/engine/sound";
import { wantOf } from "@/engine/wishes";
import type { MonitorChoice } from "@/engine/planner";
import { actions, useStore, useView } from "@/state/store";
import { player, preview, usePlayer, usePreview } from "@/state/player";
import { cx } from "./ui";
import { dB, describe, fixFor, instruct, signed, type View } from "@/state/view";

/** Positions of the sound sliders in the open panel. Nothing here has been sent to OBS. */
interface Draft {
  gainDb?: number;
  tone?: Tone;
}
export const useDraft = create<Record<string, Draft>>(() => ({}));
const edit = (id: string, d: Draft) => {
  useDraft.setState((s) => ({ [id]: { ...s[id], ...d } }));
  const x = useDraft.getState()[id]!;
  preview.set(change(x));
};
const drop = (id: string, k: keyof Draft) =>
  useDraft.setState((s) => {
    const { [k]: _, ...rest } = s[id] ?? {};
    return { [id]: rest };
  });
const change = (d: Draft) => ({
  gainDb: d.gainDb ?? 0,
  low: d.tone?.low ?? 0,
  mid: d.tone?.mid ?? 0,
  high: d.tone?.high ?? 0,
});
const nameIn = (v: View, id: string) => v.blocks.find((b) => b.id === id)?.name ?? "This source";

/** Where a source can be heard best in a recording: on its own track if it has one, otherwise in its own turn on the mix. */
export function clip(
  r: Receipt | null,
  id: string,
  mix: TrackNo,
): { url: string; span: [number, number] } | null {
  const w = r?.windows.find((x) => x.sourceId === id);
  if (!r || !w) return null;
  const heard = (t: TrackNo, s: string) =>
      r.measurements.some((m) => m.sourceId === s && m.track === t && m.signal === "present"),
    on = r.assets.filter((a) => heard(a.track, id));
  const a =
    on.find((x) => r.windows.every((y) => y.sourceId === id || !heard(x.track, y.sourceId))) ??
    on.find((x) => x.track === mix) ??
    on[0];
  return a ? { url: a.url, span: [w.startSec, w.endSec] } : null;
}

export function Why({ id }: { id: string }) {
  const s = useStore(),
    v = useView();
  if (!v || !s.snapshot) return null;
  const b = v.blocks.find((x) => x.id === id);
  if (!b) return null;
  const c = checkConfiguration(
    s.snapshot,
    s.assertions.filter((a) => a.sourceId === id),
  );
  return (
    <p>
      {b.why ?? (c.find((x) => x.verdict !== "pass") ?? c[0])?.explanation ?? `${b.name} has no request yet.`}
    </p>
  );
}

const List = ({ id, choice }: { id: string; choice?: MonitorChoice }) => {
  const s = useStore(),
    v = useView()!;
  return (
    <ul className="ops">
      {fixFor(s.snapshot!, s.assertions, id, choice).operations.map((o) => (
        <li key={o.field}>
          {s.mode === "imported"
            ? instruct(o, v.blocks.find((b) => b.id === id)?.source.obsName ?? nameIn(v, id))
            : describe(o, nameIn(v, id))}
        </li>
      ))}
    </ul>
  );
};
export function FixRoute({ id, streaming }: { id: string; streaming: boolean }) {
  const s = useStore(),
    v = useView();
  if (!v || !s.snapshot) return null;
  const b = v.blocks.find((x) => x.id === id);
  if (!b) return null;
  if (!b.fix) return <p>{b.name} is already set the way you want in OBS.</p>;
  const off = streaming || !!s.busy,
    look = s.mode === "imported";
  if (b.fix.choice)
    return (
      <>
        <p>Do you still want {b.name} in your headphones?</p>
        {(
          [
            ["both", "Yes, and record them"],
            ["off", "No, just record them"],
          ] as const
        ).map(([c, label]) => (
          <div className="pick" key={c}>
            {look ? (
              <b>{c === "both" ? "To keep them, in OBS:" : "To record only, in OBS:"}</b>
            ) : (
              <button
                className={c === "both" ? "b" : "b q"}
                disabled={off}
                onClick={() => void actions.fix(id, c)}
              >
                {label}
              </button>
            )}
            <List id={id} choice={c} />
          </div>
        ))}
      </>
    );
  return (
    <>
      {b.fix.operations.length > 0 && (
        <div className="pick">
          {look ? (
            <b>In OBS:</b>
          ) : (
            <button className="b" disabled={off} onClick={() => void actions.fix(id)}>
              {b.want === "in" ? `Put ${b.name} back` : `Take ${b.name} off`}
            </button>
          )}
          <List id={id} />
        </div>
      )}
      {b.fix.manual.map((m) => (
        <p key={m.code + m.track}>
          {m.message} {m.manualSteps}
        </p>
      ))}
    </>
  );
}

const width = (d: number) => `${Math.max(2, Math.min(100, ((d + 50) / 40) * 100))}%`;
export function Level({
  id,
  against,
  streaming,
}: {
  id: string;
  against: string | null;
  streaming: boolean;
}) {
  const v = useView(),
    draft = useDraft((s) => s[id]?.gainDb),
    src = v?.blocks.map((b) => b.source) ?? [],
    me = src.find((x) => x.id === id),
    mix = v?.mix ?? 1,
    r = v?.latest ?? null;
  const pick = against && me ? src.filter((x) => x.id === id || x.id === against) : src,
    adv = me ? (compareLevel(r, me, pick, mix) ?? compareLevel(r, me, src, mix)) : null,
    start = adv?.gainDb ?? 0,
    ok = !!adv;
  useEffect(() => {
    if (!ok) return;
    edit(id, { gainDb: start });
    return () => drop(id, "gainDb");
  }, [id, start, ok]);
  if (!v || !me) return null;
  const mine = levelOf(r, id, mix),
    other = adv && levelOf(r, adv.otherId, mix);
  if (!adv || !mine || !other)
    return <p>Record a check with {me.name} on it first. Then its level can be measured.</p>;
  const gain = draft ?? start,
    room = gainRoom(me, mine),
    gap = Math.round(adv.gapDb),
    o = nameIn(v, adv.otherId);
  return (
    <>
      <p>
        {Math.abs(gap) < 2
          ? `${me.name} was recorded about as loud as ${o}.`
          : `${me.name} was recorded ${Math.abs(gap)} dB ${gap > 0 ? "quieter" : "louder"} than ${o}.`}
        {adv.limited ? " It can’t go all the way up without distorting." : ""}
      </p>
      <div className="dials">
        <div className="lv">
          <span>{me.name}</span>
          <div>
            <i style={{ width: width(mine.rms + gain) }} />
          </div>
          <em>{dB(Math.round(mine.rms + gain))}</em>
          <span>{o}</span>
          <div>
            <i style={{ width: width(other.rms) }} />
          </div>
          <em>{dB(Math.round(other.rms))}</em>
        </div>
        <Slider
          label="Volume"
          value={gain}
          min={-12}
          max={Math.max(1, room)}
          disabled={streaming}
          onChange={(gainDb) => edit(id, { gainDb })}
        />
      </div>
    </>
  );
}
const Slider = ({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (n: number) => void;
}) => (
  <label className="sl">
    <span>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={1}
      value={value}
      disabled={disabled}
      aria-valuetext={signed(value)}
      onChange={(e) => onChange(Number(e.target.value))}
    />
    <output>{signed(value)}</output>
  </label>
);

const FROM = 60,
  TO = 16_000;
/** The equalizer's shape between 60 Hz and 16 kHz, from the same three bands the preview uses. */
function curve(t: Tone) {
  const g = (h: number) =>
    t.low / (1 + (h / 800) ** 2) +
    t.high / (1 + (5000 / h) ** 2) +
    t.mid * Math.exp(-(Math.log2(h / 2000) ** 2) / 1.3);
  return Array.from(
    { length: 61 },
    (_, i) =>
      `${i ? "L" : "M"}${(i / 60) * 600},${(50 - g(FROM * (TO / FROM) ** (i / 60)) * 3.6).toFixed(1)}`,
  ).join("");
}
export function ToneControl({
  id,
  low,
  mid,
  high,
  streaming,
}: {
  id: string;
  low: number;
  mid: number;
  high: number;
  streaming: boolean;
}) {
  const v = useView(),
    draft = useDraft((s) => s[id]?.tone),
    now = draft ?? { low, mid, high, on: true };
  useEffect(() => {
    edit(id, { tone: { low: Math.round(low), mid: Math.round(mid), high: Math.round(high), on: true } });
    return () => drop(id, "tone");
  }, [id, low, mid, high]);
  if (!v) return null;
  return (
    <>
      <p>Move these while you listen. Only your ears can judge this one.</p>
      <svg className="eq" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0,50H600" className="mid" />
        <path d={curve(now)} />
      </svg>
      <div className="dials">
        {(
          [
            ["low", "Low"],
            ["mid", "Mid"],
            ["high", "High"],
          ] as const
        ).map(([k, label]) => (
          <Slider
            key={k}
            label={label}
            value={now[k]}
            min={-12}
            max={12}
            disabled={streaming}
            onChange={(n) => edit(id, { tone: { ...now, [k]: n } })}
          />
        ))}
      </div>
    </>
  );
}
/** Shown once under a panel that has sound sliders, so a level and a tone go to OBS as one change. */
export function SoundButtons({ about }: { about: string | null }) {
  const s = useStore(),
    v = useView(),
    all = useDraft(),
    p = usePreview(),
    ids = Object.keys(all).filter((id) => all[id]!.gainDb !== undefined || all[id]!.tone);
  if (!v || !ids.length) return null;
  const id = about && ids.includes(about) ? about : ids[0]!,
    d = all[id]!,
    c = clip(v.latest, id, v.mix),
    name = nameIn(v, id),
    old = (x: string) => v.blocks.find((b) => b.id === x)!.source.volumeDb ?? 0,
    wait = !!s.busy || s.gen.status === "working";
  const label = d.tone ? "Use this sound" : (d.gainDb ?? 0) < 0 ? `Turn ${name} down` : `Turn ${name} up`,
    same = !d.tone && !d.gainDb;
  return (
    <>
      <div className="bs">
        {s.mode === "imported" ? null : (
          <button
            className="b"
            disabled={wait || same}
            onClick={() =>
              void actions.setSound(
                ids.map((x) => ({
                  id: x,
                  ...(all[x]!.gainDb ? { volumeDb: Math.round((old(x) + all[x]!.gainDb!) * 10) / 10 } : {}),
                  ...(all[x]!.tone ? { tone: all[x]!.tone } : {}),
                })),
              )
            }
          >
            {label}
          </button>
        )}
        {c && (
          <button
            className="b q"
            disabled={wait}
            onClick={() => (p.playing ? preview.stop() : void preview.play(c.url, c.span, change(d)))}
          >
            {p.playing ? "Pause" : "Hear it"}
          </button>
        )}
      </div>
      {p.error && <p role="alert">{p.error}</p>}
    </>
  );
}

export function Listen({ id }: { id: string }) {
  const v = useView(),
    p = usePlayer();
  if (!v) return null;
  const name = nameIn(v, id),
    was = clip(v.before, id, v.mix),
    now = clip(v.latest, id, v.mix);
  if (!was && !now) return <p>{name} isn’t on a recording yet.</p>;
  const one = (label: string, c: NonNullable<typeof was>) => {
    const on = p.playing && p.url === c.url;
    return (
      <button
        key={label}
        className="b q"
        onClick={() => (on ? player.pause() : void player.load(c.url, c.span[0], true, c.span[1]))}
      >
        {on ? "Pause" : label}
      </button>
    );
  };
  return (
    <div className="bs">
      {was && one(`${name} before`, was)}
      {now && one(was ? `${name} now` : `Hear ${name}`, now)}
    </div>
  );
}

export function Cell({ id, track }: { id: string; track: TrackNo }) {
  const s = useStore(),
    v = useView();
  if (!v) return null;
  const a = s.assertions.find((x) => x.sourceId === id && x.track === track),
    on = a?.expectation === "present" || (!a && track === v.mix && wantOf(s.assertions, id, v.mix) === "in");
  return (
    <button
      className={cx("io", on && "in")}
      aria-label={`${on ? "In" : "Out"}, ${nameIn(v, id)} on track ${track}`}
      onClick={() => actions.setCell(id, track, on ? "absent" : "present")}
    >
      {on ? "In" : "Out"}
    </button>
  );
}
export const rowName = (v: View, t: TrackNo): string => {
  const solo = v.solo.find((x) => x.track === t);
  return t === v.mix ? "In one mix" : solo ? `${nameIn(v, solo.sourceId)} alone` : `Track ${t}`;
};
export function TrackGrid({ ids }: { ids: string[] | null }): ReactNode {
  const v = useView();
  if (!v) return null;
  const list = ids ? ids.flatMap((id) => v.blocks.find((b) => b.id === id) ?? []) : v.blocks;
  return (
    <div className="grid">
      <table>
        <thead>
          <tr>
            <td />
            {v.rows.map((t) => (
              <th key={t} scope="col">
                Track {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <th scope="row">{b.name}</th>
              {v.rows.map((t) => (
                <td key={t}>
                  <Cell id={b.id} track={t} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
