import { AppError } from "@/domain/errors";
import type { Locate, RunKit } from "@/live/rehearsal";
import { decode, hash, probe, versions } from "./browser";
import { fromFolder, save } from "./evidence";

const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** Opens the recording OBS just finished: from the chosen folder when there is one, otherwise by asking for the file. */
async function locate({ path, root, since, sleep, ask }: Locate): Promise<File> {
  const name = nameOf(path),
    get = await fromFolder(path, root).catch(() => null);
  if (get) {
    let size = -1;
    for (let i = 0; i < 40; i++) {
      const f = await get().catch(() => null);
      if (f && f.size === size && size > 0) return f;
      size = f?.size ?? -1;
      await sleep(0.25);
    }
    throw new AppError("FILE_BUSY", "The recording is still being written. Try again in a moment.", true);
  }
  let problem: string | null = null;
  for (;;) {
    const f = await ask(name, problem);
    // The name carries the date and time, so a match plus a recent change is enough to be sure it's this recording.
    if (f.name !== name) problem = `That was ${f.name}. Open ${name}.`;
    else if (f.lastModified < since - 5000) problem = "That file is older than this check.";
    else if (!f.size) problem = "That file is empty.";
    else return f;
  }
}
export const browserKit: RunKit<File> = { probe, decode, hash, versions, save, locate };
