"use client";
import { create } from "zustand";
import { playable } from "@/media/evidence";
import { useStore } from "./store";
/** One audio element for the whole app, so two recordings can never play over each other. `url` is the stored name, not what the element loads. */
let el: HTMLAudioElement | null = null,
  raf = 0,
  until = Infinity,
  want = 0;
export const usePlayer = create<{ url: string | null; playing: boolean; time: number; error: string | null }>(
  () => ({ url: null, playing: false, time: 0, error: null }),
);
const tick = () => {
  if (!el) return;
  if (el.currentTime >= until) el.pause();
  usePlayer.setState({ time: el.currentTime });
  raf = requestAnimationFrame(tick);
};
function audio() {
  if (el) return el;
  el = new Audio();
  el.preload = "auto";
  el.addEventListener("play", () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
    usePlayer.setState({ playing: true, error: null });
  });
  const stop = () => {
    cancelAnimationFrame(raf);
    usePlayer.setState({ playing: false, time: el!.currentTime });
  };
  el.addEventListener("pause", stop);
  el.addEventListener("ended", stop);
  el.addEventListener("error", () => {
    stop();
    if (el!.getAttribute("src")) usePlayer.setState({ error: "This audio couldn’t be played here." });
  });
  return el;
}
export const player = {
  async load(url: string, at: number, play: boolean, end = Infinity) {
    const a = audio(),
      me = ++want;
    a.volume = useStore.getState().volume;
    preview.stop();
    if (usePlayer.getState().url !== url) {
      a.pause();
      usePlayer.setState({ url, error: null });
      let src: string;
      try {
        src = await playable(url);
      } catch (e) {
        return usePlayer.setState({ url: null, error: (e as Error).message });
      }
      if (me !== want) return;
      a.src = src;
    }
    if (a.readyState < 1)
      await new Promise<void>((r) => {
        const f = () => {
          a.removeEventListener("loadedmetadata", f);
          a.removeEventListener("error", f);
          r();
        };
        a.addEventListener("loadedmetadata", f);
        a.addEventListener("error", f);
      });
    if (me !== want) return; // a newer request won
    until = end;
    a.currentTime = at;
    usePlayer.setState({ time: at });
    if (play) await a.play().catch(() => usePlayer.setState({ playing: false }));
  },
  pause() {
    want++;
    el?.pause();
  },
  stop() {
    want++;
    el?.pause();
    usePlayer.setState({ url: null, time: 0, error: null });
    if (el) el.removeAttribute("src");
  },
  volume(v: number) {
    useStore.setState({ volume: v });
    if (el) el.volume = v;
  },
};

/** Lets someone hear a level or tone before it is set, on the source's own part of the recording. Same three bands as OBS's equalizer, so it's close, not identical. */
interface Change {
  gainDb: number;
  low: number;
  mid: number;
  high: number;
}
let box: {
    a: HTMLAudioElement;
    ctx: AudioContext;
    gain: GainNode;
    low: BiquadFilterNode;
    mid: BiquadFilterNode;
    high: BiquadFilterNode;
  } | null = null,
  loop: [number, number] = [0, 1],
  asked = 0;
export const usePreview = create<{ playing: boolean; error: string | null }>(() => ({
  playing: false,
  error: null,
}));
export const preview = {
  set(c: Change) {
    if (!box) return;
    box.gain.gain.value = 10 ** (c.gainDb / 20);
    box.low.gain.value = c.low;
    box.mid.gain.value = c.mid;
    box.high.gain.value = c.high;
  },
  async play(url: string, span: [number, number], c: Change) {
    player.pause();
    const me = ++asked;
    if (!box) {
      const a = new Audio(),
        ctx = new AudioContext(),
        f = (type: BiquadFilterType, hz: number) =>
          new BiquadFilterNode(ctx, { type, frequency: hz, Q: type === "peaking" ? 0.6 : 1 });
      box = {
        a,
        ctx,
        gain: new GainNode(ctx),
        low: f("lowshelf", 800),
        mid: f("peaking", 2000),
        high: f("highshelf", 5000),
      };
      ctx
        .createMediaElementSource(a)
        .connect(box.low)
        .connect(box.mid)
        .connect(box.high)
        .connect(box.gain)
        .connect(ctx.destination);
      a.addEventListener("timeupdate", () => {
        if (a.currentTime >= loop[1]) a.currentTime = loop[0];
      });
      for (const e of ["play", "pause"] as const)
        a.addEventListener(e, () => usePreview.setState({ playing: !a.paused }));
    }
    const { a, ctx } = box;
    loop = span;
    preview.set(c);
    usePreview.setState({ error: null });
    try {
      await ctx.resume();
      const src = await playable(url);
      if (me !== asked) return;
      if (a.src !== new URL(src, location.href).href) a.src = src;
      a.volume = useStore.getState().volume;
      a.currentTime = span[0];
      await a.play();
    } catch (e) {
      if (me === asked)
        usePreview.setState({
          playing: false,
          error: (e as Error).name === "AbortError" ? null : "This audio couldn’t be played here.",
        });
    }
  },
  stop() {
    asked++;
    box?.a.pause();
  },
};
