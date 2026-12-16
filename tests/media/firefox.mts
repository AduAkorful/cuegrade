/** The same comparison in the installed Firefox, over WebDriver BiDi, because Playwright's own Firefox isn't the one people use. Usage: pnpm test:media:firefox */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { hashFile, decode, probe } from "../../scripts/lib/ffmpeg";
import { windowStats } from "@/proof/measure";
import { serve } from "./server";
const rec = ".obs-sandbox/recordings",
  base = existsSync(`${process.env.HOME}/snap/firefox`)
    ? `${process.env.HOME}/snap/firefox/common`
    : ".cuegrade-test";
mkdirSync(base, { recursive: true });
async function main() {
  const dir = mkdtempSync(join(base, "cgtest-")),
    srv = await serve([rec]),
    f = spawn("firefox", ["--headless", "--no-remote", "--profile", dir, "--remote-debugging-port", "0"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.once(sig, () => {
      f.kill();
      rmSync(dir, { recursive: true, force: true });
      process.exit(130);
    });
  const url = await new Promise<string>((r, j) => {
    let e = "";
    const t = setTimeout(() => j(new Error(`Firefox didn't start: ${e.slice(-200)}`)), 40_000);
    f.stderr.on("data", (d) => {
      e += d;
      const m = /WebDriver BiDi listening on (ws:\S+)/.exec(e);
      if (m) {
        clearTimeout(t);
        r(m[1]!);
      }
    });
  });
  const ws = new WebSocket(`${url}/session`);
  await new Promise((r) => (ws.onopen = r));
  let n = 0;
  const wait = new Map<number, (m: any) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    wait.get(m.id)?.(m);
  };
  const call = (method: string, params: object) =>
    new Promise<any>((r) => {
      const id = ++n;
      wait.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  let bad = 0;
  try {
    const s = await call("session.new", { capabilities: {} });
    console.log("Firefox", s.result.capabilities.browserVersion);
    const c = (await call("browsingContext.create", { type: "tab" })).result.context;
    await call("browsingContext.navigate", { context: c, url: srv.url, wait: "complete" });
    const receipts = readdirSync("fixtures/captured").map((x) =>
      JSON.parse(readFileSync(`fixtures/captured/${x}`, "utf8")),
    );
    for (const file of readdirSync(rec).filter((x) => /\.(mkv|mp4)$/.test(x))) {
      const h = await hashFile(join(rec, file)),
        r = receipts.find((x) => x.recordingHash === h);
      if (!r) continue;
      const W = [r.baselineWindow, ...r.windows].map(
          (w) => [w.startSec + 0.25, w.endSec - 0.25] as [number, number],
        ),
        v = await call("script.evaluate", {
          expression: `measure(${JSON.stringify(file)},${JSON.stringify(W)}).then(JSON.stringify)`,
          target: { context: c },
          awaitPromise: true,
        });
      const g = JSON.parse(
        v.result?.result?.value ?? JSON.stringify({ error: JSON.stringify(v).slice(0, 300) }),
      );
      if (g.error) {
        bad++;
        console.log(file, "FAILED", g.error);
        continue;
      }
      let worst = 0;
      const info = await probe(join(rec, file));
      for (const [i, a] of info.audio.entries()) {
        const d = await decode(join(rec, file), a);
        for (const [k, [p, q]] of W.entries()) {
          const w = windowStats(d.blocks, p, q)!;
          if (w.rmsDb > -90) worst = Math.max(worst, Math.abs((g.tracks[i].stats[k].rms ?? -200) - w.rmsDb));
          else if ((g.tracks[i].stats[k].rms ?? -999) > -85) worst = 99;
        }
      }
      const ok = worst < 0.3 && g.hash === h && g.tracks.every((t: any) => typeof t.plays === "number");
      if (!ok) bad++;
      console.log(
        ok ? "ok    " : "FAILED",
        file,
        `worst ${worst.toFixed(3)} dB, ${g.ms} ms, ${g.versions.browser}`,
      );
    }
  } finally {
    await Promise.race([call("browser.close", {}), new Promise((r) => setTimeout(r, 4000))]);
    srv.close();
    await new Promise((r) => setTimeout(r, 1500));
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
