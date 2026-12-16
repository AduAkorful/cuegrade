/** Runs inside the browser under test: reads a file with the app's own code and reports what it measured. */
import { decode, extract, hash, probe, versions } from "@/media/browser";
import { waveform, windowStats } from "@/proof/measure";
const finite = (v: number) => (Number.isFinite(v) ? v : null);
Object.assign(window, {
  async measure(name: string, windows: [number, number][]) {
    try {
      const file = new File([await (await fetch(`/file/${encodeURIComponent(name)}`)).blob()], name),
        t0 = performance.now(),
        info = await probe(file),
        tracks = [];
      for (const s of info.audio) {
        const d = await decode(file, s),
          x = await extract(file, s),
          a = new Audio(URL.createObjectURL(x.blob));
        const plays = await new Promise<number | string>((r) => {
          a.onloadedmetadata = () => r(a.duration);
          a.onerror = () => r(a.error?.message ?? "error");
        });
        tracks.push({
          ...s,
          durationSec: d.durationSec,
          plays,
          size: x.blob.size,
          stats: windows.map(([p, q]) => {
            const w = windowStats(d.blocks, p, q);
            return w && { rms: finite(w.rmsDb), peak: finite(w.peakDb), truncated: w.truncated };
          }),
          wave: waveform(d.blocks, 40),
        });
      }
      return {
        durationSec: info.durationSec,
        tracks,
        hash: await hash(file),
        versions: await versions(),
        ms: Math.round(performance.now() - t0),
      };
    } catch (e) {
      return { error: (e as { code?: string }).code ?? String(e) };
    }
  },
});
