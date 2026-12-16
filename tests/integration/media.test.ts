import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeRecording } from "@/proof/analyze";
import { decode, probe } from "../../scripts/lib/ffmpeg";
import { ffmpegKit } from "../../scripts/lib/ffmpeg-kit";
import { snap, src, tracks, want } from "../helpers";

// Synthetic multitrack file (not an OBS recording): tone on tracks 1 and 3 at 2–5 s, silence on track 2, and stream titles for tracks 1, 2 and 3.
let d: string, f: string;
beforeAll(() => {
  d = mkdtempSync(join(tmpdir(), "cg-"));
  f = join(d, "a.mkv");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=440:d=7,volume='if(between(t,2,5),1,0)':eval=frame",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:d=7",
    "-map",
    "0",
    "-map",
    "1",
    "-map",
    "0",
    "-c:a",
    "aac",
    "-metadata:s:a:0",
    "title=Track1",
    "-metadata:s:a:1",
    "title=Track2",
    "-metadata:s:a:2",
    "title=Track3",
    "-t",
    "7",
    f,
  ]);
});
afterAll(() => rmSync(d, { recursive: true, force: true }));
const run = (p: object = {}) =>
  analyzeRecording({
    file: f,
    snapshot: snap([src("a", { tracks: tracks(1, 3) })]),
    assertions: [want("a", 1), want("a", 2, "absent"), want("a", 3)],
    title: "t",
    baseline: { startSec: 0.3, endSec: 1.7 },
    windows: [
      {
        id: "w",
        sourceId: "a",
        startSec: 2,
        endSec: 5,
        exercise: { basis: "none", peakDbfs: null, othersPeakDbfs: null },
      },
    ],
    wallSec: 7,
    provenance: "synthetic",
    kit: { ...ffmpegKit, save: async (r) => r },
    ...p,
  });

describe("FFmpeg pipeline (synthetic file)", () => {
  it("probes, decodes and judges every track", async () => {
    const r = await run();
    expect(r.checks.map((c) => c.verdict)).toEqual(["pass", "pass", "pass"]);
    expect(r.windows[0]!.exercise.basis).toBe("cross-track");
    expect(r.recordingHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.limitations.join()).toMatch(/inferred/);
  });
  it("is inconclusive when the file is shorter than the rehearsal", async () =>
    expect((await run({ wallSec: 9 })).checks.every((c) => c.verdict === "unknown")).toBe(true));
  it("rejects corrupt and unsupported files", async () => {
    const bad = join(d, "bad.mkv");
    writeFileSync(bad, "not media");
    await expect(probe(bad)).rejects.toMatchObject({ code: "MEDIA_UNREADABLE" });
    const wav = join(d, "x.wav");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=d=1", wav]);
    await expect(probe(wav)).rejects.toMatchObject({ code: "MEDIA_UNSUPPORTED" });
  });
  it("won't follow a playlist to another file or URL", async () => {
    const p = join(d, "p.mkv");
    writeFileSync(p, "#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n");
    await expect(probe(p)).rejects.toThrow();
  });
  it("can be cancelled", async () => {
    const c = new AbortController();
    c.abort();
    await expect(decode(f, (await probe(f)).audio[0]!, c.signal)).rejects.toThrow();
  });
});
