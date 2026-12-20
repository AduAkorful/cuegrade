"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type {
  Assertion,
  Expectation,
  Mode,
  PatchOperation,
  Receipt,
  Snapshot,
  TrackNo,
} from "@/domain/schemas";
import { contractHash } from "@/domain/hash";
import { AppError } from "@/domain/errors";
import { DEMO } from "@/demo";
import { applyOperations, checkConfiguration } from "@/engine/routes";
import { draftFrom, mergeWishes, mixTrack, observed, setCell, setWant, solos, wantOf } from "@/engine/wishes";
import type { MonitorChoice } from "@/engine/planner";
import { Session, type Review } from "@/live/session";
import type { RunState } from "@/live/rehearsal";
import { pinned } from "@/media/evidence";
import { browserKit } from "@/media/kit";
import { aliasIntent, buildContext, unalias, type GenContext } from "@/openui/context";
import { guard, type PanelInfo } from "@/openui/guard";
import { answerByRules, program, type Answer, type Scene } from "@/openui/standard";
import { freeName, labelled, type Label, type Labels } from "@/engine/labels";
import { named, spellOut } from "@/engine/names";
import { programText } from "@/openui/prompt";
import spec from "@/openui/generated/schema.json";
import * as api from "./api";
import { player, preview } from "./player";
import {
  SAMPLES,
  capture,
  captureFor,
  isRecorded,
  loadKnown,
  recheck,
  replayFor,
  sampleContract,
  sampleOf,
  sampleOrder,
  type Sample,
} from "./sample";
import {
  fixable,
  buildView,
  describe,
  drift,
  fixFor,
  sameOps,
  soundOps,
  type Input,
  type SoundChange,
  type View,
} from "./view";

export type Dialog =
  "connect" | "import" | "check" | "manual" | "privacy" | "save" | "about" | "details" | null;
/** The line under the box: what just happened, or a question back. */
export interface Reply {
  text: string;
  tone: "info" | "ok" | "bad" | "ask";
  undo?: () => void;
  choices?: { label: string; run: () => void }[];
}
export interface Gen {
  status: "idle" | "working" | "ready";
  request: string;
  program: string;
  source: "live" | "replay" | "rules" | "button";
  model: string | null;
  ms: number | null;
  problems: string[];
  repaired: boolean;
  components: string[];
  note: string | null;
  sent: GenContext | null;
}
export interface Applied {
  patchId: string;
  ops: PatchOperation[];
  undoToken: string | null;
  simulated: boolean;
}
export interface Suite {
  id: string;
  title: string;
  savedAt: string;
  mode: Mode;
  sampleId: Sample["id"] | null;
  assertions: Assertion[];
  order: string[];
  snapshot: Snapshot;
  receipt: Receipt | null;
}
/** A sample's check: the captured recording, played one source at a time. */
export interface Replay {
  receipt: Receipt;
  step: number;
  playing: Receipt | null;
}

interface Data extends Input {
  ready: boolean;
  caps: api.Capabilities | null;
  sampleId: Sample["id"] | null;
  title: string;
  suiteId: string | null;
  /** What each source's wishes were before it was left out, so putting it back restores its own tracks. */
  remembered: Record<string, Assertion[]>;
  applied: Applied | null;
  tracks: boolean;
  row: TrackNo | null;
  heard: boolean;
  gen: Gen;
  panel: PanelInfo | null;
  panelKey: number;
  reply: Reply | null;
  run: RunState | null;
  replay: Replay | null;
  dialog: Dialog;
  busy: string | null;
  error: string | null;
  pending: string | null;
  suites: Suite[];
  aliases: boolean | null;
  /** What the person calls each source, by source id, for every setup opened in this browser. */
  labels: Labels;
  /** The source whose "Who is this?" is open. */
  who: string | null;
  volume: number;
}
const noGen: Gen = {
  status: "idle",
  request: "",
  program: "",
  source: "button",
  model: null,
  ms: null,
  problems: [],
  repaired: false,
  components: [],
  note: null,
  sent: null,
};
const blank = {
  mode: null,
  stale: false,
  snapshot: null,
  assertions: [],
  order: [],
  showAll: false,
  receipts: {},
  latestId: null,
  beforeId: null,
  voided: null,
  ab: "after",
  sampleId: null,
  title: "",
  suiteId: null,
  remembered: {},
  applied: null,
  tracks: false,
  row: null,
  heard: false,
  gen: noGen,
  panel: null,
  panelKey: 0,
  reply: null,
  run: null,
  replay: null,
  who: null,
  dialog: null,
  busy: null,
  error: null,
} satisfies Partial<Data>;
const initial: Data = {
  ...blank,
  connected: false,
  ready: false,
  caps: null,
  suites: [],
  aliases: null,
  labels: {},
  volume: 0.8,
  pending: null,
};

export const useStore = create<Data>()(
  persist(() => initial, {
    name: "cuegrade",
    version: 2,
    skipHydration: true,
    storage: createJSONStorage(() => localStorage),
    migrate: () => initial, // version 1 described a different screen and stored evidence elsewhere
    partialize: (s) => ({
      mode: s.mode,
      snapshot: s.snapshot,
      assertions: s.assertions,
      order: s.order,
      sampleId: s.sampleId,
      title: s.title,
      suiteId: s.suiteId,
      remembered: s.remembered,
      applied: s.applied?.simulated ? s.applied : null,
      receipts: Object.fromEntries(
        Object.entries(s.receipts).filter(([k]) => k === s.latestId || k === s.beforeId),
      ),
      latestId: s.latestId,
      beforeId: s.beforeId,
      voided: s.voided,
      tracks: s.tracks,
      suites: s.suites,
      aliases: s.aliases,
      labels: s.labels,
      volume: s.volume,
    }),
  }),
);
const set = useStore.setState,
  get = useStore.getState;
pinned.ids = () => {
  const s = get();
  return [...s.suites.flatMap((x) => x.receipt?.id ?? []), ...Object.keys(s.receipts)];
};
/** The only thing that can reach OBS. It lives as long as this tab does. */
export const session = new Session<File>(browserKit);
const label = (s: Snapshot) => labelled(s, get().labels);
session.label = label;

let memo: { k: unknown[]; v: View | null } | null = null;
export function viewOf(s: Data): View | null {
  const k = [
    s.mode,
    s.snapshot,
    s.assertions,
    s.order,
    s.showAll,
    s.receipts,
    s.latestId,
    s.beforeId,
    s.voided,
    s.ab,
    s.stale,
  ];
  if (!memo || memo.k.some((x, i) => x !== k[i])) memo = { k, v: buildView(s) };
  return memo.v;
}
export const useView = () => viewOf(useStore());

const say = (text: string, tone: Reply["tone"] = "info", more: Partial<Reply> = {}) =>
  set({ reply: { text, tone, ...more } });
const message = (e: unknown) =>
  e instanceof AppError || e instanceof api.ApiError ? e.message : "Something went wrong. Try again.";
const codeOf = (e: unknown) => (e instanceof AppError || e instanceof api.ApiError ? e.code : "");
async function busy<T>(
  label: string,
  f: () => Promise<T>,
  onError: (m: string) => void = (m) => say(m, "bad"),
): Promise<T | null> {
  set({ busy: label, error: null });
  try {
    return await f();
  } catch (e) {
    if (!codeOf(e)) console.error(e);
    if (codeOf(e) === "DISCONNECTED") set({ connected: false, stale: true });
    else if (["STALE", "CONFLICT", "NOT_CONFIRMED", "EXPIRED"].includes(codeOf(e))) {
      // These messages say the page is up to date, so make that true before the buttons come back.
      while (reading) await new Promise((r) => setTimeout(r, 50));
      await actions.refresh(true);
    }
    onError(message(e));
    return null;
  } finally {
    set({ busy: null });
  }
}
/** New wishes are judged against the recording we already have, as long as OBS hasn't changed since. The sound is the same; only the question is new. */
const wish = (assertions: Assertion[], more: Partial<Data> = {}) =>
  set((s) => {
    const l = s.latestId ? s.receipts[s.latestId] : null;
    return {
      assertions,
      ...more,
      ...(l && l.configHash === s.snapshot?.configHash
        ? { receipts: { ...s.receipts, [l.id]: recheck(l, assertions, l.contractTitle) } }
        : {}),
    };
  });
const scene = (): Scene => {
  const s = get(),
    v = viewOf(s)!;
  return {
    snapshot: s.snapshot!,
    ids: v.blocks.map((b) => b.id),
    assertions: s.assertions,
    latest: v.current || v.latest?.configHash === s.snapshot!.configHash ? v.latest : null,
    ...(s.mode === "fixture" ? { can } : {}),
  };
};
export const currentScene = scene;
export const contextFor = (aliases: boolean): GenContext => {
  const s = get(),
    v = viewOf(s)!,
    l = scene().latest,
    snapshot = { ...s.snapshot!, sources: v.blocks.map((b) => b.source) };
  return buildContext({
    snapshot,
    assertions: s.assertions,
    config: checkConfiguration(s.snapshot!, s.assertions),
    latest: l && { checks: l.checks, measurements: l.measurements, current: v.current },
    hasBefore: !!v.before,
    aliases,
    previous: aliasIntent(previous, snapshot, aliases),
  });
};
/** Suggestions in a sample stay within what was really recorded for it. */
const can = (a: Answer): boolean => {
  const s = get(),
    snap = s.snapshot!,
    e = sampleOf(s.sampleId);
  if (a.requirements) {
    const next = mergeWishes(s.assertions, a.requirements),
      ids = [...new Set(next.map((x) => x.sourceId))];
    return (["both", "off"] as const).some((c) =>
      isRecorded(
        applyOperations(
          snap,
          ids.flatMap((id) => fixFor(snap, next, id, c).operations),
        ),
      ),
    );
  }
  return (
    !a.panel ||
    a.panel.controls.every(
      ([n, id]) =>
        (n !== "Tone" && n !== "Level" && n !== "Effect" && n !== "Setting") ||
        (!!e?.sound &&
          nameOf(id as string) === e.sound.source &&
          n !== "Effect" &&
          n !== "Setting" &&
          (n === "Level" ||
            isRecorded(
              applyOperations(snap, [
                { field: "tone", sourceId: id as string, before: null, after: e.sound.tone, reason: "" },
              ]),
            ))),
    )
  );
};
/** A recorded answer whose setup was never recorded would lead nowhere in a sample, so it isn't offered. */
const led = new Map<string, boolean>();
export function followable(request: string): boolean {
  const s = get();
  if (s.mode !== "fixture" || !s.snapshot) return true;
  const key = `${s.snapshot.configHash} ${contractHash(s.assertions)} ${request}`,
    known = led.get(key);
  if (known !== undefined) return known;
  const r = replayFor(request, s.snapshot.configHash),
    g = r && guard(r.program, schema, contextFor(false), named(request, s.snapshot.sources)),
    ok = !g || (g.ok && (!g.requirements.length || can({ requirements: g.requirements })));
  led.set(key, ok);
  return ok;
}
/** A sample can only check setups that were really recorded. */
async function recordable(assertions: Assertion[]): Promise<boolean> {
  const s = get();
  if (s.mode !== "fixture" || !s.snapshot) return true;
  const ids = [...new Set(assertions.map((a) => a.sourceId))];
  for (const c of ["both", "off"] as const) {
    const ops = ids.flatMap((id) => fixFor(s.snapshot!, assertions, id, c).operations);
    if (await captureFor(applyOperations(s.snapshot, ops))) return true;
  }
  return false;
}
const noCapture = (
  undo?: () => void,
  text = "This sample was never recorded that way, so it can’t be checked here.",
) =>
  say(text, "info", {
    undo,
    choices: [{ label: "Connect OBS", run: () => actions.open("connect") }],
  });

/** The request before the one being answered. */
let previous = "";
let toldRules = false;
let abort: AbortController | null = null,
  poll: ReturnType<typeof setInterval> | null = null,
  reading = false,
  replayId = 0;
const quiet = () => {
  abort?.abort();
  player.pause();
  preview.stop();
};

export const actions = {
  async boot() {
    await useStore.persist.rehydrate();
    if (get().mode === "live-obs") set({ stale: true });
    if (get().mode === "fixture") void loadKnown();
    set({ ready: true });
    try {
      set({ caps: await api.capabilities() });
    } catch {
      /* the app works without a model */
    }
  },
  home() {
    previous = "";
    quiet();
    player.stop();
    replayId++;
    actions.unwatch();
    session.cancel();
    set({ ...blank, pending: null });
  },
  open: (dialog: Dialog) => {
    preview.stop();
    set({ dialog, error: null });
  },
  close: () => set({ dialog: null, error: null }),
  dismiss: () => set({ reply: null }),
  closePanel() {
    preview.stop();
    const r = get().reply;
    // The sentence that introduced the panel goes with it; a problem stays.
    set({ panel: null, ...(get().panel && r && r.tone !== "bad" ? { reply: null } : {}) });
  },

  // ── Opening a setup ─────────────────────────────────────────────────────────
  async openSample(id: Sample["id"], request?: string) {
    void loadKnown();
    quiet();
    player.stop();
    const e = sampleOf(id)!,
      start = await capture(e.start),
      rows = sampleContract(e, start.snapshot),
      r = recheck(start, rows, e.title);
    set({
      ...blank,
      mode: "fixture",
      sampleId: id,
      snapshot: start.snapshot,
      title: e.title,
      assertions: rows,
      order: sampleOrder(e, start.snapshot),
      receipts: { [r.id]: r },
      latestId: r.id,
      pending: null,
    });
    if (request) await actions.ask(request);
  },
  openImported(snapshot: Snapshot, title: string) {
    quiet();
    player.stop();
    set({ ...blank, mode: "imported", snapshot: label(snapshot), title });
    actions.draft();
    actions.resume();
  },
  /** Starts from what OBS does now, so the person only has to correct it. Nothing is confirmed yet. */
  draft() {
    const s = get(),
      v = viewOf(s);
    if (v && !s.assertions.length)
      set({
        assertions: draftFrom(
          s.snapshot!,
          v.blocks.map((b) => b.id),
        ),
      });
  },
  resume() {
    const p = get().pending;
    set({ pending: null });
    if (p) void actions.ask(p);
  },
  async connect(url: string, password: string) {
    const r = await busy(
      "connect",
      () => session.connect(url, password),
      (error) => set({ error }),
    );
    if (!r) return false;
    const keep = get().mode === "live-obs" && !!get().assertions.length; // reconnecting keeps the wishes and the evidence
    if (!keep) {
      quiet();
      player.stop();
    }
    const then = keep ? get().suites.find((x) => x.id === get().suiteId)?.snapshot : null;
    set({
      ...(keep ? {} : blank),
      connected: true,
      mode: "live-obs",
      snapshot: r.snapshot,
      title: keep ? get().title : (r.snapshot.scene ?? "My setup"),
      stale: false,
      dialog: null,
      applied: null,
    });
    actions.draft();
    if (then) {
      const d = drift(label(then), r.snapshot);
      say(
        d.length
          ? `Since you saved this: ${d.slice(0, 4).join(". ")}.`
          : "Nothing has changed in OBS since you saved this.",
        d.length ? "info" : "ok",
      );
    }
    actions.resume();
    return true;
  },
  async disconnect() {
    await session.disconnect().catch(() => {});
    set({ connected: false });
    actions.home();
  },
  async refresh(quietly = false) {
    if (get().mode !== "live-obs" || reading || !session.connected) {
      if (get().mode === "live-obs" && !session.connected) set({ connected: false, stale: true });
      return;
    }
    reading = true;
    try {
      const old = get().snapshot,
        snapshot = await session.snapshot();
      // A change made while this read was running has already put something newer on screen.
      if (get().mode !== "live-obs" || get().snapshot !== old) return;
      const same = old?.configHash === snapshot.configHash;
      if (!same || !quietly || get().stale) set({ snapshot, stale: false, connected: true });
      if (old && !same && !get().busy) {
        actions.closePanel();
        const d = drift(old, snapshot);
        say(
          d.length
            ? `Changed in OBS: ${d.slice(0, 3).join(". ")}.`
            : "Something changed in OBS, so this page was updated.",
        );
      } else if (!quietly) say("This page matches OBS.", "ok");
    } catch (e) {
      set({ connected: session.connected, stale: !session.connected });
      if (!quietly) say(message(e), "bad");
    } finally {
      reading = false;
    }
  },

  // ── Who is who ──────────────────────────────────────────────────────────────
  askWho: (who: string | null) => {
    preview.stop();
    set({ who, panel: null, reply: null });
  },
  /** Names a source in Cuegrade only. Null goes back to the name in OBS. Recordings keep their results; only the words change. */
  setLabel(id: string, l: Label | null) {
    const s = get(),
      snap = s.snapshot!,
      { [id]: _, ...rest } = s.labels,
      labels = l ? { ...rest, [id]: { ...l, name: freeName(l.name, id, snap.sources) } } : rest;
    set({
      labels,
      who: null,
      snapshot: labelled(snap, labels),
      receipts: Object.fromEntries(
        Object.entries(s.receipts).map(([k, r]) => [
          k,
          recheck({ ...r, snapshot: labelled(r.snapshot, labels) }, r.assertions, r.contractTitle),
        ]),
      ),
    });
  },

  // ── Wishes ──────────────────────────────────────────────────────────────────
  toggleWant(id: string) {
    const s = get(),
      mix = mixTrack(s.snapshot!, s.assertions),
      to = wantOf(s.assertions, id, mix) === "in" ? "out" : "in",
      mine = s.assertions.filter((a) => a.sourceId === id),
      was = s.assertions;
    const next = setWant(s.snapshot!, was, id, to, s.remembered[id]);
    preview.stop();
    wish(next, {
      remembered: to === "out" ? { ...s.remembered, [id]: mine } : s.remembered,
      panel: null,
      reply: null,
      ab: "after",
    });
    void recordable(next).then((ok) => {
      if (!ok && get().assertions === next)
        noCapture(() => {
          wish(was);
          set({ reply: null });
        });
    });
  },
  setCell(id: string, track: TrackNo, e: Expectation) {
    const was = get().assertions,
      next = setCell(was, id, track, e);
    wish(next, { reply: null, ab: "after" });
    void recordable(next).then((ok) => {
      if (!ok)
        noCapture(() => {
          wish(was);
          set({ reply: null });
        });
    });
  },
  confirm: () => wish(get().assertions.map((a) => ({ ...a, confirmed: true }))),
  toggleTracks: () => set((s) => ({ tracks: !s.tracks, row: null })),
  toggleHidden: () => {
    set((s) => ({ showAll: !s.showAll }));
  },

  // ── Listening ───────────────────────────────────────────────────────────────
  setRow: (row: TrackNo) => set({ row, heard: true }),
  setAb: (ab: "before" | "after") => set({ ab, panel: null }),
  setHeard: () => set({ heard: true }),

  // ── Changing OBS ────────────────────────────────────────────────────────────
  /** The button sits next to the exact change. The click agrees to that change for that source, and nothing else is written. */
  async fix(id: string, choice?: MonitorChoice) {
    const s = get(),
      assertions = s.assertions.map((a) => (a.sourceId === id ? { ...a, confirmed: true } : a)),
      mine = assertions.filter((a) => a.sourceId === id),
      f = fixFor(s.snapshot!, assertions, id, choice);
    if (f.choice)
      return actions.show({
        panel: { title: `You hear ${nameOf(id)}. OBS doesn’t.`, about: id, controls: [["FixRoute", id]] },
      });
    if (!f.operations.length) return;
    wish(assertions);
    await change(f.operations, () =>
      session.preview({
        kind: "routing",
        assertions: mine,
        baseHash: s.snapshot!.configHash,
        monitorChoice: choice ? { [id]: choice } : {},
        overrides: {},
      }),
    );
  },
  /** Every off source a button can put right, as one change with one undo. */
  async fixAll() {
    const s = get(),
      ids = fixable(viewOf(s)!).map((b) => b.id),
      assertions = s.assertions.map((a) => (ids.includes(a.sourceId) ? { ...a, confirmed: true } : a)),
      mine = assertions.filter((a) => ids.includes(a.sourceId)),
      // What the person hears in their headphones stays as it is.
      ops = ids.flatMap((id) => fixFor(s.snapshot!, assertions, id, "both").operations);
    if (!ops.length) return;
    wish(assertions);
    await change(ops, () =>
      session.preview({
        kind: "routing",
        assertions: mine,
        baseHash: s.snapshot!.configHash,
        monitorChoice: Object.fromEntries(
          fixable(viewOf(s)!).flatMap((b) => (b.fix!.choice ? [[b.id, "both" as const]] : [])),
        ),
        overrides: {},
      }),
    );
  },
  /** Writes levels, tone, filters and settings as one change with one undo. */
  async setSound(changes: SoundChange[]) {
    const s = get(),
      e = sampleOf(s.sampleId);
    let note = "",
      ops = soundOps(s.snapshot!.sources, changes);
    if (!ops.length) return actions.closePanel();
    if (s.mode === "fixture") {
      const only = e?.sound;
      if (!only)
        return noCapture(
          undefined,
          "This sample was never recorded with a sound change, so it can’t be heard here. The game stream sample was.",
        );
      if (
        ops.some((o) => o.field !== "volume" && o.field !== "tone") ||
        ops.some((o) => nameOf(o.sourceId) !== only.source)
      )
        return noCapture(
          undefined,
          `In this sample only ${only.source}’s level and tone were recorded again, so this can’t be heard here.`,
        );
      const real = ops.map((o) =>
        o.field === "volume"
          ? { ...o, after: only.volumeDb }
          : o.field === "tone"
            ? { ...o, after: only.tone }
            : o,
      );
      if (!sameOps(real, ops)) note = "This sample only has one recorded setting, so it uses that.";
      ops = real;
      if (!(await captureFor(applyOperations(s.snapshot!, ops))))
        return ops.some((o) => o.field === "tone")
          ? say(
              "In this sample the tone was recorded after the level was raised. Level it first, then shape the tone.",
            )
          : noCapture(
              undefined,
              `In this sample ${only.source} was recorded again only once everything else was fixed. Fix the other blocks first, then try this again.`,
            );
    }
    await change(
      ops,
      () =>
        session.preview({
          kind: "sound",
          assertions: s.assertions.filter((a) => a.confirmed),
          baseHash: s.snapshot!.configHash,
          operations: ops,
        }),
      note,
    );
  },
  async undo() {
    const s = get(),
      p = s.applied;
    if (!p) return;
    preview.stop();
    if (p.simulated) {
      const back = p.ops.map((o) => ({ ...o, before: o.after, after: o.before }) as PatchOperation).reverse();
      set({
        snapshot: applyOperations(s.snapshot!, back),
        applied: null,
        panel: null,
        reply: { text: "Undone.", tone: "ok" },
      });
      return follow(back);
    }
    const r = await busy("undo", () => session.undo(p.patchId, p.undoToken!));
    if (!r) return;
    set({
      ...(r.snapshot ? { snapshot: r.snapshot } : { stale: true }),
      voided: s.latestId,
      panel: null,
      ...(r.ok ? { applied: null } : {}),
    });
    if (r.ok) follow(p.ops);
    if (r.ok) say("Undone. OBS is back to how it was.", "ok");
    else say("OBS didn’t accept the undo. Check these settings in OBS.", "bad");
  },

  // ── The check ───────────────────────────────────────────────────────────────
  async record(control: "cuegrade" | "manual" = "cuegrade") {
    const s = get(),
      was = s.assertions;
    quiet();
    if (s.mode === "fixture") {
      actions.confirm();
      const r = await captureFor(s.snapshot!);
      if (!r) return noCapture();
      set({ panel: null, reply: null, dialog: null });
      return actions.play(recheck(r, get().assertions, s.title));
    }
    actions.confirm();
    const run = await busy(
      "run",
      () =>
        session.start({
          assertions: get().assertions,
          title: s.title || "Check",
          control,
          baseHash: s.snapshot!.configHash,
          consent: true,
        }),
      (error) => set({ error }),
    );
    if (run) {
      set({ run, dialog: null, panel: null, reply: null });
      actions.watch();
    } else wish(was);
  },
  /** Plays a captured check the way a live one looks: one source at a time, with its real sound. */
  async play(receipt: Receipt) {
    const me = ++replayId,
      ok = () => me === replayId,
      mix = mixTrack(receipt.snapshot, receipt.assertions),
      order = get().order,
      last = get().latestId ? get().receipts[get().latestId!]! : null,
      rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const on = (r: Receipt | null, id: string) =>
      !!r?.measurements.some((m) => m.sourceId === id && m.track === mix && m.signal === "present");
    set({ replay: { receipt, step: -1, playing: null } });
    await rest(1300);
    for (const [i, id] of order.entries()) {
      if (!ok()) return;
      const from = on(receipt, id) ? receipt : on(last, id) ? last : null,
        w = from?.windows.find((x) => x.sourceId === id),
        a = from?.assets.find((x) => x.track === mix);
      set({ replay: { receipt, step: i, playing: from } });
      if (w && a) void player.load(a.url, w.startSec, true, w.endSec);
      else player.pause();
      await rest(2600);
    }
    if (ok()) {
      player.pause();
      actions.finish(receipt);
    }
  },
  unwatch() {
    if (poll) clearInterval(poll);
    poll = null;
  },
  watch() {
    actions.unwatch();
    poll = setInterval(() => {
      const r = session.run;
      if (!r) {
        actions.unwatch();
        return set({ run: null });
      }
      const run = r.view();
      if (run.phase === "results") {
        actions.unwatch();
        if (r.receipt) actions.finish(r.receipt);
        return;
      }
      if (run.phase === "cancelled") {
        actions.unwatch();
        set({ run: null });
        return say("Stopped. OBS isn’t recording.", "ok");
      }
      set({ run });
      if (run.phase === "error") {
        actions.unwatch();
        if (!session.connected) set({ connected: false, stale: true });
      }
    }, 100);
  },
  stopCheck() {
    if (get().replay) {
      replayId++;
      player.pause();
      set({ replay: null });
      return say(
        "Stopped before the end, so there’s no result. Record a check again when you’re ready.",
        "ok",
      );
    }
    if (get().run?.phase === "error") return set({ run: null });
    session.cancel();
  },
  finish(r: Receipt) {
    set((s) => {
      const prev = s.latestId ? s.receipts[s.latestId]! : null,
        before =
          prev && prev.recordingHash !== r.recordingHash ? prev : s.beforeId ? s.receipts[s.beforeId]! : null;
      return {
        receipts: { ...(before ? { [before.id]: before } : {}), [r.id]: r },
        latestId: r.id,
        beforeId: before && before.recordingHash !== r.recordingHash ? before.id : null,
        voided: null,
        replay: null,
        run: null,
        dialog: null,
        ab: "after",
        row: null,
        heard: false,
        panel: null,
        reply: null,
      };
    });
    player.stop();
  },

  // ── Asking ──────────────────────────────────────────────────────────────────
  async ask(text: string) {
    const s = get(),
      t = text.trim();
    if (!t || s.gen.status === "working") return;
    if (!s.snapshot) {
      const game = /\b(gam\w+|stream\w*|discord|twitch)\b/i.test(t);
      return set({
        pending: t,
        reply: {
          text: "Where should Cuegrade set that up?",
          tone: "ask",
          choices: [
            { label: "In my own OBS", run: () => actions.open("connect") },
            ...[...SAMPLES]
              .sort((a) => ((a.id === "stream") === game ? -1 : 1))
              .map((e) => ({
                label: `Try it on the sample: ${e.title.toLowerCase()}`,
                run: () => void actions.openSample(e.id, t),
              })),
          ],
        },
      });
    }
    if (!s.snapshot.sources.length)
      return say("There’s no audio source here yet. Add one in OBS, then press Refresh.");
    if (s.mode !== "fixture" && s.caps?.model && s.aliases === null)
      return set({ pending: t, dialog: "privacy" });
    quiet();
    set({ reply: null, panel: null, who: null, ab: "after" });
    const asked = spellOut(t, s.snapshot.sources);
    await generate(asked);
    previous = asked;
  },
  async setAliases(aliases: boolean) {
    set({ aliases, dialog: null });
    actions.resume();
  },
  stopAsking() {
    abort?.abort();
    set({ gen: noGen, panel: null });
  },
  /** A panel opened by a button. It's the same language a model writes, so there is one way to draw a panel. */
  show(a: Answer) {
    preview.stop();
    player.pause();
    settle(program(a), "button", "");
  },

  // ── Saved checks ────────────────────────────────────────────────────────────
  save(title: string) {
    const s = get(),
      v = viewOf(s)!,
      id = s.suiteId ?? crypto.randomUUID(),
      suite: Suite = {
        id,
        title: title.trim().slice(0, 80) || "My check",
        savedAt: new Date().toISOString(),
        mode: s.mode!,
        sampleId: s.sampleId,
        assertions: s.assertions,
        order: s.order,
        snapshot: s.snapshot!,
        receipt: v.current ? v.latest : null,
      };
    set({
      suites: [suite, ...s.suites.filter((x) => x.id !== id)].slice(0, 20),
      suiteId: id,
      title: suite.title,
      dialog: null,
    });
    say("Saved in this browser. Open it before your next session to see what changed.", "ok");
  },
  openSaved(id: string) {
    const x = get().suites.find((y) => y.id === id);
    if (!x) return;
    quiet();
    player.stop();
    const live = x.mode === "live-obs";
    set({
      ...blank,
      mode: x.mode,
      sampleId: x.sampleId,
      snapshot: label(x.snapshot),
      stale: live,
      order: x.order,
      title: x.title,
      suiteId: id,
      assertions: x.assertions.map((a) => ({ ...a, confirmed: true })),
      receipts: x.receipt ? { [x.receipt.id]: { ...x.receipt, snapshot: label(x.receipt.snapshot) } } : {},
      latestId: x.receipt?.id ?? null,
      voided: live ? (x.receipt?.id ?? null) : null,
      dialog: live && !session.connected ? "connect" : null,
    });
    if (live && session.connected)
      void session
        .snapshot()
        .then((now) => {
          const d = drift(label(x.snapshot), now);
          set({ snapshot: now, stale: false, connected: true });
          say(
            d.length
              ? `Since you saved this: ${d.slice(0, 4).join(". ")}.`
              : "Nothing has changed in OBS since you saved this.",
            d.length ? "info" : "ok",
          );
        })
        .catch((e) => say(message(e), "bad"));
  },
  deleteSaved(id: string) {
    const s = get(),
      x = s.suites.find((y) => y.id === id);
    set({ suites: s.suites.filter((y) => y.id !== id), suiteId: s.suiteId === id ? null : s.suiteId });
    if (x)
      say(`Deleted “${x.title}”.`, "info", {
        undo: () => set((y) => ({ suites: [x, ...y.suites], reply: null })),
      });
  },
};
/** "OBS now records…" follows a change the person asked for here. What they said themselves stays, so a change against it is still pointed out. */
function follow(ops: PatchOperation[]) {
  const { snapshot, assertions } = get(),
    ids = new Set(ops.map((o) => o.sourceId)),
    stale = [...ids].filter((id) => {
      const mine = assertions.filter((a) => a.sourceId === id);
      return mine.length > 0 && mine.every(observed);
    });
  if (!snapshot || !stale.length) return;
  const order = [...new Set(assertions.map((a) => a.sourceId))];
  wish(
    order.flatMap((id) =>
      stale.includes(id) ? draftFrom(snapshot, [id]) : assertions.filter((a) => a.sourceId === id),
    ),
  );
}
const nameOf = (id: string) => get().snapshot?.sources.find((x) => x.id === id)?.name ?? "this source";

/** Makes one change. In a sample it only changes the picture; in OBS it is written, read back, and rolled back if anything fails. */
async function change(ops: PatchOperation[], review: () => Promise<Review>, note = "") {
  const s = get();
  preview.stop();
  const what = ops.map((o) => describe(o, nameOf(o.sourceId))).join(". "),
    undo = () => void actions.undo();
  if (s.mode === "fixture") {
    set({
      snapshot: applyOperations(s.snapshot!, ops),
      applied: { patchId: crypto.randomUUID(), ops, undoToken: null, simulated: true },
      panel: null,
    });
    follow(ops);
    return say(
      [note, `${what}. This is a sample, so your OBS wasn’t touched.`].filter(Boolean).join(" "),
      "ok",
      { undo },
    );
  }
  if (s.mode !== "live-obs") return;
  const r = await busy("change", async () => {
    const v = await review();
    if (!sameOps(v.patch.operations, ops))
      throw new AppError(
        "STALE",
        "The change no longer matches what you were shown, so nothing was written. Check it and try again.",
      );
    return session.apply(v.patch.id, v.token);
  });
  if (!r) return;
  set({ ...(r.snapshot ? { snapshot: r.snapshot, stale: false } : { stale: true }), voided: s.latestId });
  if (!r.ok)
    return say(
      r.results.some((x) => x.restored === false)
        ? "OBS didn’t accept every change, and some settings couldn’t be put back. Check them in OBS."
        : "OBS didn’t accept the change, so everything was put back.",
      "bad",
    );
  set({ applied: { patchId: r.patchId, ops, undoToken: r.undoToken, simulated: false }, panel: null });
  follow(ops);
  say(`Done in OBS, and read back: ${what}.`, "ok", { undo });
}

const schema = spec as never;
/** Takes a checked program and puts it on screen. Wishes from it stay unconfirmed until the person acts on them. */
function settle(
  text: string,
  source: Gen["source"],
  request: string,
  more: Partial<Gen> = {},
  ctx = contextFor(false),
): boolean {
  const ai = source === "live" || source === "replay",
    g = guard(text, schema, ctx, ai ? named(request, get().snapshot!.sources) : undefined);
  if (!g.ok) {
    if (source === "button" || source === "rules")
      console.error("Cuegrade built an invalid panel", g.problems, text);
    set((s) => ({ gen: { ...s.gen, problems: g.problems } }));
    return false;
  }
  const s = get(),
    was = s.assertions,
    next = g.requirements.length
      ? mergeWishes(
          was,
          g.requirements.map((r) => was.find((a) => a.id === r.id && a.expectation === r.expectation) ?? r),
        )
      : was,
    moved = contractHash(next) !== contractHash(was);
  if (moved) wish(next);
  // The track view shows who goes where, but fixes live on the blocks. So it only opens by itself when nothing is left to fix.
  const apart =
    moved &&
    !viewOf(get())!.off.length &&
    solos(next, mixTrack(s.snapshot!, next)).length !== solos(was, mixTrack(s.snapshot!, was)).length;
  // A track table over the blocks would hide the fix buttons the person needs next.
  const covers =
    moved &&
    viewOf(get())!.off.length > 0 &&
    g.components.includes("TrackGrid") &&
    g.components.every((c) => ["Stage", "Panel", "Note", "TrackGrid"].includes(c));
  const choices = g.question?.options.map((label) => ({ label, run: () => void actions.ask(label) }));
  set({
    panel: covers ? null : g.panel,
    who: null,
    panelKey: s.panelKey + 1,
    ...(apart ? { tracks: true } : moved ? { tracks: false } : {}),
    gen: {
      ...noGen,
      status: "ready",
      request,
      program: text,
      source,
      components: g.components,
      sent: source === "live" ? ctx : null,
      ...more,
    },
    reply: g.question
      ? { text: g.question.prompt, tone: "ask", choices }
      : g.reply
        ? {
            text: g.reply,
            tone: "info",
            ...(moved
              ? {
                  undo: () => {
                    wish(was, { tracks: s.tracks });
                    set({ reply: null });
                  },
                }
              : {}),
          }
        : // A panel with nothing to say still has to own up to who answered.
          source === "rules" && more.note
          ? { text: more.note, tone: "info" }
          : null,
  });
  if (moved)
    void recordable(next).then((ok) => {
      if (!ok && get().assertions === next)
        noCapture(() => {
          wish(was, { tracks: s.tracks });
          set({ reply: null });
        });
    });
  return true;
}
async function generate(request: string) {
  const ac = (abort = new AbortController()),
    s = get(),
    aliases = s.mode !== "fixture" && s.aliases !== false,
    ctx = contextFor(aliases),
    shown = viewOf(s)!.blocks.map((b) => b.source),
    small = { ...s.snapshot!, sources: shown },
    t0 = performance.now();
  // Stand-ins become real names again here, after the answer has arrived.
  const real = (p: string) =>
    unalias(p, (n) =>
      ctx.sources[n - 1]?.label === `Source ${n}` ? JSON.stringify(shown[n - 1]!.name).slice(1, -1) : null,
    );
  const rules = (note: string | null, problems: string[] = []) =>
    void settle(program(answerByRules(request, scene())), "rules", request, { note, problems });
  const replay = s.mode === "fixture" ? replayFor(request, s.snapshot!.configHash) : null;
  if (replay && settle(replay.program, "replay", request, { model: replay.model, ms: replay.ms })) return;
  if (!s.caps?.model) {
    // Said in full once; after that a few words still own up to who answered.
    const first = !toldRules;
    toldRules = true;
    return rules(
      !first
        ? "Matched by simple rules, not the AI."
        : DEMO
          ? "This online demo doesn’t call the AI, so simple rules matched your words. Run Cuegrade on your computer with a key for live answers."
          : "No AI model is set up on this copy, so simple rules matched your words.",
    );
  }
  let repair: { program: string; problems: string[] } | undefined;
  set({ gen: { ...noGen, status: "working", request, source: "live", sent: ctx } });
  for (let attempt = 0; attempt < 2; attempt++) {
    let text = "",
      model = s.caps.model.id;
    try {
      const res = await api.generate(
        {
          intent: aliasIntent(request, small, aliases),
          context: ctx,
          ...(repair ? { repair } : {}),
        },
        ac.signal,
      );
      model = res.headers.get("x-cuegrade-model") ?? model;
      const rd = res.body!.getReader(),
        dec = new TextDecoder();
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (ac.signal.aborted) return;
        const early = guard(text, schema, ctx).panel;
        set((x) => ({
          gen: { ...x.gen, program: real(programText(text)), model },
          ...(early?.about && early.title ? { panel: { ...early, title: real(early.title) } } : {}),
        }));
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      set({ panel: null });
      return rules(
        `${message(codeOf(e) ? e : new AppError("PROVIDER", "The AI’s answer was cut off."))} Simple rules matched your words instead.`,
      );
    }
    if (ac.signal.aborted) return;
    text = real(programText(text));
    if (
      settle(
        text,
        "live",
        request,
        { model, ms: Math.round(performance.now() - t0), repaired: attempt > 0 },
        ctx,
      )
    )
      return;
    repair = { program: text.slice(0, 20_000), problems: get().gen.problems };
    set({ panel: null });
  }
  rules(
    "The AI’s answer didn’t pass its safety checks. Simple rules matched your words instead.",
    repair?.problems,
  );
}
