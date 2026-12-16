/** Uses a fake OBS to force failures a healthy OBS won't produce. Real recordings are covered by tests/live. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Rehearsal } from "@/live/rehearsal";
import type { Receipt } from "@/domain/schemas";
import { snap, src, want } from "../helpers";
type Rec = (e: { state: string; at: number; path: string | null }) => void;
function fake(o: { confirmStop?: boolean; refuseStops?: number } = {}) {
  const f = {
    connected: true,
    onRecord: null as Rec | null,
    onMeters: null,
    stops: 0,
    version: { obs: "t", websocket: "t", platform: "t" },
    assertIdle: async () => {},
    media: async () => {},
    mediaState: async () => ({ durationMs: 1000, state: "PLAYING" }),
    recordDirectory: async () => "/nope",
    startRecord: async () => {
      f.onRecord?.({ state: "OBS_WEBSOCKET_OUTPUT_STARTED", at: performance.now(), path: null });
    },
    stopRecord: async () => {
      f.stops++;
      if (f.stops <= (o.refuseStops ?? 0)) throw new Error("output is starting");
      if (o.confirmStop !== false)
        setTimeout(
          () =>
            f.onRecord?.({
              state: "OBS_WEBSOCKET_OUTPUT_STOPPED",
              at: performance.now(),
              path: "/nope/a.mkv",
            }),
          300,
        );
      return "/nope/a.mkv";
    },
  };
  return f;
}
const S = snap([src("a")]),
  start = (f: ReturnType<typeof fake>, control: "cuegrade" | "manual" = "cuegrade") => {
    const r = new Rehearsal(f as never, S, [want("a", 1)], "t", control, {
      locate: async () => "",
      save: async (x: Receipt) => x,
    } as never);
    return { r, done: r.run() };
  };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("stopping a rehearsal", () => {
  it("reports cancelled only after OBS confirms the stop", async () => {
    const f = fake(),
      { r, done } = start(f);
    await vi.advanceTimersByTimeAsync(1000);
    r.cancel();
    await vi.advanceTimersByTimeAsync(50);
    expect(r.state.phase).toBe("stopping");
    expect(r.active).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(r.state.phase).toBe("cancelled");
    expect(f.stops).toBe(1);
  });
  it("says so when OBS never confirms", async () => {
    const f = fake({ confirmStop: false }),
      { r, done } = start(f);
    await vi.advanceTimersByTimeAsync(1000);
    r.cancel();
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    expect(r.state.phase).toBe("error");
    expect(r.state.error?.code).toBe("STILL_RECORDING");
  });
  it("asks again when OBS refuses the first stop", async () => {
    const f = fake({ refuseStops: 2 }),
      { r, done } = start(f);
    await vi.advanceTimersByTimeAsync(1000);
    r.cancel();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(r.state.phase).toBe("cancelled");
    expect(f.stops).toBe(3);
  });
  it("never stops a recording it didn't start", async () => {
    const f = fake(),
      { r, done } = start(f, "manual");
    await f.startRecord();
    await vi.advanceTimersByTimeAsync(1000);
    r.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(r.state.phase).toBe("cancelled");
    expect(f.stops).toBe(0);
  });
  it("rejects a recording someone else stopped", async () => {
    const f = fake(),
      { r, done } = start(f);
    await vi.advanceTimersByTimeAsync(1000);
    f.onRecord?.({ state: "OBS_WEBSOCKET_OUTPUT_STOPPED", at: performance.now(), path: "/nope/a.mkv" });
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
    expect(r.state.error?.code).toBe("RECORD_STOPPED");
    expect(f.stops).toBe(0);
  });
});
