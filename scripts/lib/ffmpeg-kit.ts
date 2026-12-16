/** FFmpeg version of the media kit. Used by the fixture scripts and tests only; the app itself reads recordings in the browser. */
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { AppError } from "@/domain/errors";
import { Receipt, type TrackNo } from "@/domain/schemas";
import type { Locate, RunKit } from "@/live/rehearsal";
import type { ProbedAudio } from "@/proof/mapping";
import { decode, extractTrack, ffmpegVersion, hashFile, probe } from "./ffmpeg";

const ROOT = join(process.cwd(), process.env.CUEGRADE_DATA_DIR ?? ".cuegrade-data", "receipts");
export const trackFile = (id: string, t: TrackNo) => join(ROOT, id, `track-${t}.m4a`);
export const deleteReceipt = (id: string) => rm(join(ROOT, id), { recursive: true, force: true });
async function save(r: Receipt, file: string, streams: ProbedAudio[]): Promise<Receipt> {
  const d = join(ROOT, r.id),
    tmp = `${d}.tmp`;
  await mkdir(tmp, { recursive: true, mode: 0o700 });
  try {
    for (const a of r.assets) {
      const m = r.mappings.find((x) => x.obsTrack === a.track)!;
      await extractTrack(
        file,
        streams.find((s) => s.streamIndex === m.streamIndex)!,
        join(tmp, `track-${a.track}.m4a`),
      );
    }
    const ok = Receipt.parse(r);
    await writeFile(join(tmp, "receipt.json"), JSON.stringify(ok), { mode: 0o600 });
    await rename(tmp, d);
    return ok;
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
}
/** The path comes from OBS, so it must resolve inside OBS's own recording folder before it is opened. */
async function locate({ path, root, sleep }: Locate) {
  let real: string, base: string;
  try {
    real = await realpath(path);
    base = await realpath(root ?? "");
  } catch {
    throw new AppError("FILE_MISSING", "The finished recording couldn't be found.", true);
  }
  if (!root || !real.startsWith(base + sep))
    throw new AppError(
      "FILE_OUTSIDE",
      "OBS reported a recording outside its recording folder, so it wasn't opened.",
    );
  let size = -1;
  for (let i = 0; i < 40; i++) {
    const s = (await stat(real)).size;
    if (s === size && s > 0) return real;
    size = s;
    await sleep(0.25);
  }
  throw new AppError("FILE_BUSY", "The recording is still being written. Try again in a moment.", true);
}
export const ffmpegKit: RunKit<string> = {
  probe,
  decode,
  hash: hashFile,
  versions: async () => ({ ffmpeg: (await ffmpegVersion()) ?? "unknown" }),
  save,
  locate,
};
