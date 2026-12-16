/** The browser reader against FFmpeg, on the same files. FFmpeg is the independent second opinion. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { windowStats } from "@/proof/measure";
import { decode, hashFile, probe } from "../../scripts/lib/ffmpeg";
import { serve } from "./server";

type Stat = { rms: number | null; peak: number | null; truncated: boolean } | null;
interface Out {
  error?: string;
  durationSec: number;
  hash: string;
  ms: number;
  versions: Record<string, string>;
  tracks: {
    title: string | null;
    codec: string;
    channels: number;
    sampleRate: number;
    durationSec: number;
    plays: number;
    stats: Stat[];
  }[];
}
let d: string, srv: Awaited<ReturnType<typeof serve>>;
const rec = ".obs-sandbox/recordings";
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
const tone = "sine=440:d=7,volume='if(between(t,2,5),1,0)':eval=frame",
  pair = [
    "-f",
    "lavfi",
    "-i",
    tone,
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:d=7",
    "-map",
    "0",
    "-map",
    "1",
    "-metadata:s:a:0",
    "title=Track1",
    "-metadata:s:a:1",
    "title=Track3",
    "-t",
    "7",
  ];
test.beforeAll(async () => {
  d = mkdtempSync(join(tmpdir(), "cgm-"));
  ff(...pair, "-c:a", "aac", join(d, "aac.mkv"));
  ff(...pair, "-c:a", "aac", join(d, "aac.mp4"));
  ff(
    ...pair,
    "-c:a",
    "aac",
    "-movflags",
    "+frag_keyframe+empty_moov",
    "-frag_duration",
    "1000000",
    join(d, "frag.mp4"),
  );
  ff(...pair, "-c:a", "libopus", "-ar", "48000", join(d, "opus.mkv"));
  ff(...pair, "-c:a", "aac", "-ar", "44100", join(d, "cd.mkv"));
  ff(...pair, "-c:a", "flac", join(d, "flac.mkv"));
  ff(...pair, "-c:a", "pcm_s16le", join(d, "pcm.mkv"));
  // Opposite phase in each ear: mixing to mono would wrongly read as silence.
  ff(
    "-f",
    "lavfi",
    "-i",
    `${tone},pan=stereo|c0=c0|c1=-1*c0`,
    "-c:a",
    "aac",
    "-metadata:s:a:0",
    "title=Track1",
    join(d, "phase.mkv"),
  );
  // One second of audio removed but timestamps kept, as when an encoder stalls.
  ff(
    "-i",
    join(d, "aac.mkv"),
    "-map",
    "0",
    "-c",
    "copy",
    "-bsf:a",
    "noise=drop=between(pts*tb\\,0.5\\,1.5)",
    join(d, "gap.mkv"),
  );
  writeFileSync(join(d, "bad.mkv"), "not media");
  ff("-f", "lavfi", "-i", "sine=d=1", join(d, "x.wav"));
  ff("-f", "lavfi", "-i", "color=d=1:s=64x64", join(d, "mute.mkv"));
  const whole = readFileSync(join(d, "aac.mkv"));
  writeFileSync(join(d, "cut.mkv"), whole.subarray(0, Math.floor(whole.length * 0.6)));
  srv = await serve([d, rec]);
});
test.afterAll(() => {
  srv?.close();
  rmSync(d, { recursive: true, force: true });
});

const WINDOWS: [number, number][] = [
  [0.3, 1.7],
  [2.25, 4.75],
  [5.4, 6.6],
];
async function compare(
  page: import("@playwright/test").Page,
  path: string,
  name: string,
  windows: [number, number][],
) {
  const got = (await page.evaluate(
    ([n, w]) => (window as never as { measure: (a: unknown, b: unknown) => Promise<unknown> }).measure(n, w),
    [name, windows] as const,
  )) as Out;
  expect(got.error).toBeUndefined();
  const info = await probe(path);
  expect(got.hash).toBe(await hashFile(path));
  expect(got.tracks.length).toBe(info.audio.length);
  if (!/mp4/.test(name)) expect(got.tracks.map((t) => t.title)).toEqual(info.audio.map((t) => t.title));
  else expect(got.tracks.map((t) => t.title)).toEqual(["Track1", "Track3"]); // ffprobe only shows the handler name for MP4
  let worst = 0;
  for (const [i, s] of info.audio.entries()) {
    const want = await decode(path, s),
      t = got.tracks[i]!;
    expect(t.channels).toBe(s.channels);
    expect(Math.abs(t.durationSec - want.durationSec)).toBeLessThan(0.06);
    expect(Math.abs(t.plays - want.durationSec)).toBeLessThan(0.1);
    for (const [k, [a, b]] of windows.entries()) {
      const w = windowStats(want.blocks, a, b)!,
        g = t.stats[k]!;
      expect(g.truncated).toBe(w.truncated);
      if (w.rmsDb > -90) {
        const off = Math.abs(g.rms! - w.rmsDb);
        worst = Math.max(worst, off);
        expect(off, `${name} track ${i} window ${k}: ${g.rms} vs ${w.rmsDb}`).toBeLessThan(0.3);
      } else expect(g.rms ?? -999).toBeLessThan(-85);
    }
  }
  return { worst, ms: got.ms, versions: got.versions };
}
test.beforeEach(async ({ page }) => {
  await page.goto(srv.url);
});
for (const name of [
  "aac.mkv",
  "aac.mp4",
  "frag.mp4",
  "opus.mkv",
  "cd.mkv",
  "flac.mkv",
  "pcm.mkv",
  "phase.mkv",
  "gap.mkv",
])
  test(`${name} measures the same as FFmpeg`, async ({ page }) => {
    const r = await compare(page, join(d, name), name, WINDOWS);
    test.info().annotations.push({ type: "worst dB", description: r.worst.toFixed(3) });
  });
test("refuses damaged, unsupported and silent files", async ({ page }) => {
  for (const [n, code] of [
    ["bad.mkv", "MEDIA_UNSUPPORTED"],
    ["x.wav", "MEDIA_UNSUPPORTED"],
    ["mute.mkv", "NO_AUDIO"],
  ] as const)
    expect(
      await page.evaluate(
        (x) => (window as never as { measure: (a: string, b: never[]) => Promise<Out> }).measure(x, []),
        n,
      ),
    ).toEqual({ error: code });
  const cut = await page.evaluate(
    (w) => (window as never as { measure: (a: string, b: unknown) => Promise<Out> }).measure("cut.mkv", w),
    WINDOWS,
  );
  if (!cut.error) expect(cut.tracks[0]!.stats.at(-1)?.truncated ?? true).toBe(true); // a cut-off file can be read, but never passes as complete
});
test("real OBS recordings measure the same as FFmpeg", async ({ page }) => {
  test.skip(!existsSync(rec), "no sandbox recordings on this computer");
  test.setTimeout(240_000);
  const { worst, count, ms } = { worst: [] as number[], count: 0, ms: [] as number[] } as {
    worst: number[];
    count: number;
    ms: number[];
  };
  const receipts = readdirSync("fixtures/captured").map((f) =>
      JSON.parse(readFileSync(`fixtures/captured/${f}`, "utf8")),
    ),
    files = readdirSync(rec).filter((f) => /\.(mkv|mp4)$/.test(f));
  let n = count;
  for (const f of files) {
    const h = await hashFile(join(rec, f)),
      r = receipts.find((x) => x.recordingHash === h);
    if (!r) continue;
    const x = await compare(
      page,
      join(rec, f),
      f,
      [r.baselineWindow, ...r.windows].map((w) => [w.startSec + 0.25, w.endSec - 0.25]),
    );
    worst.push(x.worst);
    ms.push(x.ms);
    n++;
    console.log(
      `  ${f}: ${r.windows.length} cues, worst ${x.worst.toFixed(3)} dB, ${x.ms} ms, ${x.versions.browser}`,
    );
  }
  expect(n).toBeGreaterThan(0);
});
