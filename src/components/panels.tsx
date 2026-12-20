"use client";
/** The controls a panel can be made of. Facts and numbers always come from the store, never from generated text. */
import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import type { Receipt, Tone, TrackNo } from "@/domain/schemas";
import { checkConfiguration } from "@/engine/routes";
import { aimOf, amountOf, compareLevel, gainRoom, isVoice, levelOf, startGain } from "@/engine/sound";
import { wantOf } from "@/engine/wishes";
import {
  CATALOG,
  STRENGTHS,
  filterFor,
  settingOf,
  strengthOf,
  type EffectChoice,
  type EffectId,
  type SettingId,
  type Strength,
} from "@/engine/effects";
import type { MonitorChoice } from "@/engine/planner";
import { actions, useStore, useView } from "@/state/store";
import { player, preview, usePlayer, usePreview } from "@/state/player";
import type { Link } from "./motion";
import { cx } from "./ui";
import { toggleCode, useCode } from "./program";
import {
  dB,
  describe,
  effectOf,
  fixFor,
  instruct,
  signed,
  soundOps,
  type Block,
  type View,
} from "@/state/view";

/** Positions of the sound sliders in the open panel. Nothing here has been sent to OBS. */
interface Draft {
  gainDb?: number;
  tone?: Tone;
  effects?: Partial<Record<EffectId, EffectChoice>>;
  settings?: Partial<Record<SettingId, number>>;
}
export const useDraft = create<Record<string, Draft>>(() => ({}));
/** The place on each block where its own controls go. Empty unless a change is being shown on the blocks. */
const useSlots = create<Record<string, HTMLElement | null>>(() => ({}));
/** Draws a control on the block it belongs to, or where the answer put it when blocks aren't holding controls. */
function OnBlock({ id, children }: { id: string; children: ReactNode }) {
  const at = useSlots((s) => s[id]);
  return at ? createPortal(children, at) : children;
}
const edit = (id: string, d: Draft) => {
  useDraft.setState((s) => ({ [id]: { ...s[id], ...d } }));
  preview.set(change(useDraft.getState()[id]!));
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
const changeFor = (id: string, d: Draft, volumeDb: number) => ({
  id,
  ...(d.gainDb ? { volumeDb: Math.round((volumeDb + d.gainDb) * 10) / 10 } : {}),
  ...(d.tone ? { tone: d.tone } : {}),
  effects: Object.values(d.effects ?? {}),
  settings: Object.entries(d.settings ?? {}).map(([k, value]) => ({
    setting: k as SettingId,
    value: value!,
  })),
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
/** For someone only heard in headphones. The button changes nothing about what the person hears; the link is there for those who want that too. */
export const PutBack = ({ b, off }: { b: Block; off: boolean }) => (
  <>
    <button className="b" data-go disabled={off} onClick={() => void actions.fix(b.id, "both")}>
      Put {b.name} back
    </button>
    <button className="link alt" disabled={off} onClick={() => void actions.fix(b.id, "off")}>
      and take {b.name} out of my headphones
    </button>
  </>
);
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
    return look ? (
      <div className="pick">
        <b>In OBS:</b>
        <List id={id} choice="both" />
      </div>
    ) : (
      <div className="pick">
        <PutBack b={b} off={off} />
        <List id={id} choice="both" />
      </div>
    );
  return (
    <>
      {b.fix.operations.length > 0 && (
        <div className="pick">
          {look ? (
            <b>In OBS:</b>
          ) : (
            <button className="b" data-go disabled={off} onClick={() => void actions.fix(id)}>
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

const pct = (d: number) => Math.max(2, Math.min(100, ((d + 50) / 40) * 100)),
  width = (d: number) => `${pct(d)}%`;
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
    // A source meant to stay off the recording is never what a level is matched to.
    src = v?.blocks.filter((b) => b.id === id || b.want !== "out").map((b) => b.source) ?? [],
    me = src.find((x) => x.id === id),
    mix = v?.mix ?? 1,
    r = v?.latest ?? null,
    // The words of the request this panel answers: "too loud" starts turned down, "too quiet" turned up,
    // and a size in dB is taken as said.
    request = useStore((s) => (s.panel ? s.gen.request : "")),
    aim = aimOf(request),
    amount = amountOf(request);
  const pick = against && me ? src.filter((x) => x.id === id || x.id === against) : src,
    adv = me ? (compareLevel(r, me, pick, mix) ?? compareLevel(r, me, src, mix)) : null,
    heard = me && adv ? levelOf(r, id, mix) : null,
    start = adv && heard ? startGain(adv, aim, gainRoom(me!, heard), amount) : 0,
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
    <OnBlock id={id}>
      <div className="fx wide">
        <p className="look">
          {Math.abs(gap) < 2
            ? `${me.name} was recorded about as loud as ${o}.`
            : `${me.name} was recorded ${Math.abs(gap)} dB ${gap > 0 ? "quieter" : "louder"} than ${o}.`}
          {aim === "down" && gap >= 2 ? " It’s already the quieter of the two, so this widens the gap." : ""}
          {aim === "up" && gap <= -2 ? " It’s already the louder of the two, so this widens the gap." : ""}
          {aim === "up" && room < 1
            ? ` ${me.name} can’t go any louder without distorting.`
            : adv.limited && aim !== "down"
              ? " It can’t go all the way up without distorting."
              : ""}
        </p>
        <div className="dials">
          {/* Solid is what was recorded; the stripes are what this change adds or takes off. */}
          <div className="lv look">
            <span>{me.name}</span>
            <div>
              <i style={{ width: width(Math.min(mine.rms, mine.rms + gain)) }} />
              <u
                className={gain < 0 ? "cut" : undefined}
                style={{
                  width: `${pct(Math.max(mine.rms, mine.rms + gain)) - pct(Math.min(mine.rms, mine.rms + gain))}%`,
                }}
              />
            </div>
            <em>
              {Math.round(gain) !== 0 && <s>{dB(Math.round(mine.rms)).replace(/\s*dB$/, "")}</s>}
              {dB(Math.round(mine.rms + gain))}
            </em>
            <span>{o}</span>
            <div>
              <i style={{ width: width(other.rms) }} />
            </div>
            <em>{dB(Math.round(other.rms))}</em>
          </div>
          {Math.round(gain) !== 0 && (
            <p className="lvk look">
              Striped: the {Math.abs(Math.round(gain))} dB this {gain > 0 ? "adds" : "takes off"}
            </p>
          )}
          <Slider
            label="Volume"
            value={gain}
            min={-12}
            max={Math.max(1, room)}
            disabled={streaming}
            onChange={(gainDb) => edit(id, { gainDb })}
          />
        </div>
      </div>
    </OnBlock>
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
/** How tall the picture's edge is, in dB. It steps rather than following the sliders, so a slider still visibly moves the line. */
const span = (t: Tone) =>
  [4, 8].find((x) => Math.max(Math.abs(t.low), Math.abs(t.mid), Math.abs(t.high)) <= x) ?? 12;
/** The equalizer's shape between 60 Hz and 16 kHz, from the same three bands the preview uses. */
function curve(t: Tone) {
  const k = 44 / span(t);
  const g = (h: number) =>
    t.low / (1 + (h / 800) ** 2) +
    t.high / (1 + (5000 / h) ** 2) +
    t.mid * Math.exp(-(Math.log2(h / 2000) ** 2) / 1.3);
  return Array.from(
    { length: 61 },
    (_, i) => `${i ? "L" : "M"}${(i / 60) * 600},${(50 - g(FROM * (TO / FROM) ** (i / 60)) * k).toFixed(1)}`,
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
    <OnBlock id={id}>
      <div className="fx wide">
        <p>Move these while you listen. Only your ears can judge this one.</p>
        <svg className="eq look" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={`${curve(now)}L600,50L0,50Z`} className="area" />
          <path d="M0,50H600" className="mid" />
          <path d={curve(now)} className="line" />
        </svg>
        <div className="eqk look" aria-hidden="true">
          {(
            [
              ["Bass", now.low],
              ["Mids", now.mid],
              ["Treble", now.high],
            ] as const
          ).map(([name, n]) => (
            <span key={name}>
              {name}
              <b>{signed(Math.round(n))}</b>
            </span>
          ))}
        </div>
        <div className="dials">
          {(
            [
              ["low", "Bass"],
              ["mid", "Mids"],
              ["high", "Treble"],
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
      </div>
    </OnBlock>
  );
}
const LEVELS: Record<Strength, string> = { off: "Off", light: "Light", medium: "Medium", strong: "Strong" };
/** A row of choices where exactly one is on. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T | null;
  disabled: boolean;
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="seg" disabled={disabled}>
      <legend className="sr">{label}</legend>
      {options.map(([v, text]) => (
        <label key={v}>
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}
export function Effect({
  id,
  effect,
  strength,
  against,
  streaming,
}: {
  id: string;
  effect: EffectId;
  strength: Strength;
  against: string | null;
  streaming: boolean;
}) {
  const v = useView(),
    s = useStore(),
    draft = useDraft((d) => d[id]?.effects?.[effect]),
    b = v?.blocks.find((x) => x.id === id),
    under = against ?? v?.blocks.find((x) => x.id !== id && isVoice(x.source))?.id ?? undefined;
  useEffect(() => {
    const put = (c: EffectChoice | undefined) =>
      useDraft.setState((d) => {
        const { [effect]: _, ...rest } = d[id]?.effects ?? {};
        return { [id]: { ...d[id], effects: c ? { ...rest, [effect]: c } : rest } };
      });
    put({ effect, strength, ...(effect === "duck" && under ? { against: under } : {}) });
    return () => put(undefined);
  }, [id, effect, strength, under]);
  if (!v || !b) return null;
  const spec = CATALOG[effect],
    now = strengthOf(b.source, effect),
    have = filterFor(b.source, effect),
    pick = draft ?? { effect, strength, against: under },
    set = (c: Partial<EffectChoice>) =>
      edit(id, { effects: { ...useDraft.getState()[id]?.effects, [effect]: { ...pick, ...c } } }),
    theirs = have && have.name !== spec.name;
  return (
    <OnBlock id={id}>
      <div className="fx">
        <h3>
          {spec.title} <em>{b.name}</em>
        </h3>
        <p>{spec.about}</p>
        {effect === "duck" && (
          <label className="under">
            <span>Lowers while you hear</span>
            <select
              value={pick.against ?? ""}
              disabled={streaming}
              onChange={(e) => set({ against: e.target.value })}
            >
              {v.blocks
                .filter((x) => x.id !== id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <Choice
          label={`${spec.title} strength on ${b.name}`}
          options={
            effect === "flip"
              ? ([
                  ["off", "Off"],
                  ["medium", "On"],
                ] as const)
              : STRENGTHS.map((k) => [k, LEVELS[k]] as const)
          }
          value={pick.strength}
          disabled={streaming || !!s.busy}
          onChange={(strength) => set({ strength })}
        />
        {now !== "off" && (
          <p className="now">
            {theirs ? `You already have “${have.name}” here` : "Already on"}
            {now === "custom" ? ", with your own settings." : ` at ${LEVELS[now].toLowerCase()}.`}
          </p>
        )}
      </div>
    </OnBlock>
  );
}
const SETTING_TITLE: Record<SettingId, string> = {
  volume: "Volume",
  mute: "Mute",
  headphones: "Your headphones",
  balance: "Left and right",
  delay: "Delay",
};
export function Setting({
  id,
  setting,
  value,
  streaming,
}: {
  id: string;
  setting: SettingId;
  value: number;
  streaming: boolean;
}) {
  const v = useView(),
    s = useStore(),
    draft = useDraft((d) => d[id]?.settings?.[setting]),
    b = v?.blocks.find((x) => x.id === id);
  useEffect(() => {
    const put = (n: number | undefined) =>
      useDraft.setState((d) => {
        const { [setting]: _, ...rest } = d[id]?.settings ?? {};
        return { [id]: { ...d[id], settings: n === undefined ? rest : { ...rest, [setting]: n } } };
      });
    put(value);
    return () => put(undefined);
  }, [id, setting, value]);
  if (!v || !b) return null;
  const n = draft ?? value,
    was = settingOf(b.source, setting),
    off = streaming || !!s.busy,
    set = (x: number) => edit(id, { settings: { ...useDraft.getState()[id]?.settings, [setting]: x } }),
    label = `${SETTING_TITLE[setting]} for ${b.name}`;
  if (was === null) return <p>OBS didn’t say how this is set on {b.name}.</p>;
  return (
    <OnBlock id={id}>
      <div className="fx">
        <h3>
          {SETTING_TITLE[setting]} <em>{b.name}</em>
        </h3>
        {setting === "mute" ? (
          <Choice
            label={label}
            options={[
              [0, "Sound on"],
              [1, "Muted"],
            ]}
            value={n >= 1 ? 1 : 0}
            disabled={off}
            onChange={set}
          />
        ) : setting === "headphones" ? (
          <Choice
            label={label}
            options={[
              [0, "Recording only"],
              [1, "Both"],
              [2, "Headphones only"],
            ]}
            value={n}
            disabled={off}
            onChange={set}
          />
        ) : setting === "volume" ? (
          <Slider label="Volume (dB)" value={n} min={-60} max={20} disabled={off} onChange={set} />
        ) : setting === "balance" ? (
          <Slider label="Left to right" value={n} min={-100} max={100} disabled={off} onChange={set} />
        ) : (
          <>
            <p>Holds this source back, to line it up with a camera or a second microphone.</p>
            <label className="ms">
              <span>Milliseconds</span>
              <input
                type="number"
                min={-950}
                max={20000}
                value={n}
                disabled={off}
                onChange={(e) => set(Number(e.target.value))}
              />
            </label>
          </>
        )}
      </div>
    </OnBlock>
  );
}
/** Sources the open panel has put something to, in no particular order. */
const touched = (all: Record<string, Draft>) =>
  Object.keys(all).filter((id) => {
    const d = all[id]!;
    return (
      d.gainDb !== undefined ||
      d.tone ||
      Object.keys(d.effects ?? {}).length > 0 ||
      Object.keys(d.settings ?? {}).length > 0
    );
  });
/** Everything the open panel would change, and what that means in OBS. */
function useChanges(v: View | null) {
  const all = useDraft();
  if (!v) return { ids: [], changes: [], ops: [] };
  const ids = touched(all),
    changes = ids.map((x) => changeFor(x, all[x]!, v.blocks.find((b) => b.id === x)?.source.volumeDb ?? 0));
  return {
    ids,
    changes,
    ops: soundOps(
      v.blocks.map((b) => b.source),
      changes,
    ),
  };
}
/** Sound changes are shown on the blocks they change. Anything about who is recorded is not a sound change. */
export const onBlocks = (program: string | null) =>
  !!program && /\b(Effect|Setting|Level|Tone)\(/.test(program) && !/\b(TrackGrid|FixRoute)\(/.test(program);
/** The blocks already have a view with a row per track, so a grid answer opens that instead of drawing a table. */
export const onRows = (program: string | null) =>
  !!program && /\bTrackGrid\(/.test(program) && !/\b(Level|Tone|Effect|Setting)\(/.test(program);
/** Who lowers whom: what OBS already does, and what the open panel would add. */
export function useLinks(v: View): Link[] {
  const all = useDraft(),
    seen = new Set(v.blocks.map((b) => b.id)),
    links = v.blocks.flatMap((b): Link[] => {
      const plan = all[b.id]?.effects?.duck,
        f = filterFor(b.source, "duck"),
        name = f?.on ? f.settings.sidechain_source : null,
        from = v.blocks.find((x) => (x.source.obsName ?? x.source.name) === name)?.id,
        real = from ? [{ from, to: b.id, live: true }] : [];
      if (!plan || plan.against === from) return real;
      return plan.against && plan.strength !== "off"
        ? [...real, { from: plan.against, to: b.id, live: false }]
        : real;
    });
  return links.filter((l) => seen.has(l.from) && l.from !== l.to);
}
export const usePlanned = (v: View | null, on: boolean) => {
  const { ids } = useChanges(v);
  return on ? ids : [];
};
/** What is about to happen to one block, written on that block. */
export function Planned({ id, adjusting }: { id: string; adjusting: boolean }) {
  const s = useStore(),
    v = useView(),
    slot = useRef<HTMLDivElement>(null),
    ops = useChanges(v).ops.filter((o) => o.sourceId === id);
  useLayoutEffect(() => {
    useSlots.setState({ [id]: slot.current });
    return () => useSlots.setState({ [id]: null });
  }, [id]);
  if (!v) return null;
  return (
    <div className="pan plan">
      {!adjusting &&
        (ops.length ? (
          <ul className="ops">
            {ops.map((o, i) => (
              <li key={i}>
                <strong>
                  {effectOf(
                    o,
                    v.blocks.map((b) => b.source),
                  )}
                </strong>
                <small>
                  {s.mode === "imported" ? instruct(o, nameIn(v, id)) : describe(o, nameIn(v, id))}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <p>Already set this way</p>
        ))}
      {/* Folded, a control shows only its picture of the change (marked .look); Adjust opens the rest. */}
      <div className={cx("slot", adjusting && "open")} ref={slot} />
    </div>
  );
}
/** The one place to say yes, under the blocks, for every kind of panel. */
export function PanelButtons({
  about,
  adjusting,
  onAdjust,
}: {
  about: string | null;
  adjusting: boolean;
  /** Absent when the panel already shows its controls. */
  onAdjust: (() => void) | null;
}) {
  const s = useStore(),
    v = useView(),
    all = useDraft(),
    p = usePreview(),
    { ids, changes, ops } = useChanges(v),
    code = useCode(),
    wait = !!s.busy || s.gen.status === "working",
    id = about && ids.includes(about) ? about : ids[0],
    d = id ? all[id] : undefined,
    c = v && id ? clip(v.latest, id, v.mix) : null,
    name = v && id ? nameIn(v, id) : "",
    // Level and tone can be played here before they're written. OBS's filters can only be heard from a new recording.
    only = ids.every(
      (x) => !Object.keys(all[x]!.effects ?? {}).length && !Object.keys(all[x]!.settings ?? {}).length,
    );
  return (
    <div className="bs">
      {p.error && <p role="alert">{p.error}</p>}
      {s.reply?.undo && (
        <button className="link" onClick={s.reply.undo}>
          Undo
        </button>
      )}
      <button className="link" onClick={actions.closePanel}>
        Close
      </button>
      {s.gen.program && s.gen.status === "ready" && (
        <button className="link" aria-pressed={code} onClick={toggleCode}>
          {code ? "Picture" : "Program"}
        </button>
      )}
      {onAdjust && ids.length > 0 && (
        <button className="link" aria-expanded={adjusting} onClick={onAdjust}>
          {adjusting ? "Done adjusting" : "Adjust"}
        </button>
      )}
      {d && c && only && (
        <button
          className="b q"
          disabled={wait}
          onClick={() => (p.playing ? preview.stop() : void preview.play(c.url, c.span, change(d)))}
        >
          {p.playing ? "Pause" : "Hear it"}
        </button>
      )}
      {d && s.mode !== "imported" && (
        <button
          className="b"
          data-go
          disabled={wait || !ops.length}
          onClick={() => void actions.setSound(changes)}
        >
          {!only
            ? "Apply in OBS"
            : d.tone
              ? "Use this sound"
              : (d.gainDb ?? 0) < 0
                ? `Turn ${name} down`
                : `Turn ${name} up`}
        </button>
      )}
    </div>
  );
}
/** For a panel that mixes controls: what they add up to in OBS. */
export function PanelOps() {
  const s = useStore(),
    v = useView(),
    { ops } = useChanges(v),
    said = ops.filter((o) => o.field !== "volume" && o.field !== "tone");
  if (!v || !said.length) return null;
  return (
    <ul className="ops">
      {said.map((o, i) => (
        <li key={i}>
          {s.mode === "imported" ? instruct(o, nameIn(v, o.sourceId)) : describe(o, nameIn(v, o.sourceId))}
        </li>
      ))}
    </ul>
  );
}

export const OUT_OF_REACH = ["reverb", "echo", "stream", "record", "edit", "video"] as const;
export type OutOfReach = (typeof OUT_OF_REACH)[number];
/** What Cuegrade can't do, drawn rather than said, with the nearest thing it can. The words are fixed here, never generated. */
export function CantDo({ what, id }: { what: OutOfReach; id: string | null }) {
  const s = useStore(),
    v = useView();
  if (!v) return null;
  const voice = (id && v.blocks.find((b) => b.id === id)) || v.blocks.find((b) => isVoice(b.source)),
    who = voice?.name ?? "the voice",
    check = v.canCheck && !s.busy && s.mode !== "imported",
    go = (run: () => void) => () => {
      actions.closePanel();
      run();
    };
  // A check proves who will be heard; while a source is off, opening its fix comes first.
  const missing = v.off[0],
    next: [string | null, (() => void) | null] = check
      ? ["Record a check", go(() => (s.mode === "fixture" ? void actions.record() : actions.open("check")))]
      : missing && s.mode !== "imported"
        ? [`Fix ${missing.name} first`, go(() => void actions.ask(`Why is ${missing.name} missing?`))]
        : [null, null];
  const say: Record<OutOfReach, [string, string, string | null, (() => void) | null]> = {
    reverb: [
      "OBS has no reverb.",
      `It can’t add space or echo to a voice. A warmer tone can make ${who} sound fuller instead.`,
      voice ? `Make ${who} sound warmer` : null,
      voice ? go(() => void actions.ask(`Make ${who} sound warmer`)) : null,
    ],
    echo: [
      "OBS can’t take echo out.",
      `Echo is the room, recorded along with the voice. A gate quiets the room between ${who}’s words.`,
      voice ? `Add a gate to ${who}` : null,
      voice ? go(() => void actions.ask(`Add a gate to ${who}`)) : null,
    ],
    stream: [
      "Cuegrade never goes live.",
      "Starting a stream stays your call, in OBS. Cuegrade checks who will be heard before you do.",
      ...next,
    ],
    record: [
      "Your recordings are yours to start.",
      "Cuegrade only makes short checks, to prove who will be heard.",
      ...next,
    ],
    edit: [
      "A finished recording can’t be changed here.",
      "Cuegrade sets OBS up before you record, so the next one comes out right.",
      ...next,
    ],
    video: [
      "Cuegrade only handles sound.",
      "Scenes, cameras and video settings stay in OBS. Here you choose who is heard on each track.",
      "Show the tracks",
      go(() => {
        if (!useStore.getState().tracks) actions.toggleTracks();
      }),
    ],
  };
  const [big, small, label, run] = say[what];
  return (
    <div className={cx("cant", what)}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {what === "reverb" || what === "echo" ? (
          <g className="pic-waves">
            <path d="M88 82v36M100 70v60M112 82v36" />
            {[0, 1, 2].map((i) => (
              <g key={i} style={{ "--i": i } as CSSProperties}>
                <path d={`M${66 - i * 18} ${70 - i * 14}q-${14 + i * 4} ${30 + i * 14} 0 ${60 + i * 28}`} />
                <path d={`M${134 + i * 18} ${70 - i * 14}q${14 + i * 4} ${30 + i * 14} 0 ${60 + i * 28}`} />
              </g>
            ))}
          </g>
        ) : what === "stream" ? (
          <g className="pic-live">
            <rect x="34" y="70" width="132" height="60" rx="30" />
            <circle cx="66" cy="100" r="9" className="dot" />
            <text x="120" y="111">
              LIVE
            </text>
          </g>
        ) : what === "record" ? (
          <g className="pic-rec">
            <circle cx="100" cy="100" r="58" />
            <circle cx="100" cy="100" r="30" className="dot" />
          </g>
        ) : what === "edit" ? (
          <g className="pic-file">
            <path d="M52 34h70l26 26v106H52z" />
            <path d="M68 118h8M84 98v40M100 108v20M116 92v52M132 112v12" />
          </g>
        ) : (
          <g className="pic-screen">
            <rect x="34" y="48" width="132" height="88" rx="8" />
            <path d="M84 162h32M100 136v26" />
            <path d="M90 76l26 16-26 16z" className="fill" />
          </g>
        )}
        <path d="M36 164L164 36" className="strike" pathLength={1} />
      </svg>
      <div>
        <p className="big">{big}</p>
        <p>{small}</p>
        {label && run && (
          <button className="b" data-go onClick={run}>
            {label}
          </button>
        )}
      </div>
    </div>
  );
}
export function Listen({ id }: { id: string }) {
  const v = useView(),
    p = usePlayer(),
    d = useDraft((s) => s[id]);
  if (!v) return null;
  // A level or tone change already has "Hear it" under the blocks, which plays this clip with the change on it.
  if (
    d &&
    (d.tone || d.gainDb !== undefined) &&
    !Object.keys(d.effects ?? {}).length &&
    !Object.keys(d.settings ?? {}).length
  )
    return null;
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
  const v = useView(),
    program = useStore((s) => s.gen.program);
  if (!v) return null;
  if (onRows(program)) return null;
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
