/** Records every sample scenario through the real OBS sandbox, using the app's own adapter, planner, runner and analyzer. */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import OBSWebSocket from "obs-websocket-js";
import { LiveObs } from "@/obs/live";
import { Rehearsal } from "@/live/rehearsal";
import { deleteReceipt, ffmpegKit, trackFile } from "../lib/ffmpeg-kit";
import { planPatch, type MonitorChoice } from "@/engine/planner";
import { assertionId, type Assertion, type Expectation, type Receipt, type TrackNo } from "@/domain/schemas";
import { SANDBOX_URL, sandboxPassword, setupScene } from "../obs/setup-scene";

const log = (...x: unknown[]) => console.log(...x);
async function main() {
  const raw = new OBSWebSocket();
  await raw.connect(SANDBOX_URL, sandboxPassword());
  await setupScene(raw);
  await raw.call("SetProfileParameter", {
    parameterCategory: "AdvOut",
    parameterName: "RecTracks",
    parameterValue: "7",
  });
  const obs = new LiveObs();
  await obs.connect(SANDBOX_URL, sandboxPassword());
  let snap = await obs.snapshot();
  const id = (n: string) => snap.sources.find((s) => s.name === n)!.id;
  const rows: [string, Expectation, Expectation, Expectation][] = [
    ["Host", "present", "present", "absent"],
    ["Guest", "present", "absent", "present"],
    ["Music", "present", "absent", "absent"],
    ["Talkback", "absent", "absent", "absent"],
  ];
  const contract: Assertion[] = rows.flatMap(([n, ...e]) =>
    e.map((x, i) => ({
      id: assertionId(id(n), (i + 1) as TrackNo),
      sourceId: id(n),
      track: (i + 1) as TrackNo,
      expectation: x,
      origin: "template" as const,
      confirmed: true,
    })),
  );
  const G = id("Guest"),
    K = id("Talkback");

  const rehearse = async (key: string) => {
    snap = await obs.snapshot();
    let r!: Receipt;
    const run = new Rehearsal(obs, snap, contract, "Interview with isolated tracks", "cuegrade", {
      ...ffmpegKit,
      save: async (...x) => (r = await ffmpegKit.save(...x)),
    });
    await run.run();
    if (run.state.phase !== "results") throw new Error(`${key}: ${JSON.stringify(run.state.error)}`);
    const dir = `public/fixtures/${key}`;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const a of r.assets) {
      copyFileSync(trackFile(r.id, a.track), `${dir}/track-${a.track}.m4a`);
      a.url = `/fixtures/${key}/track-${a.track}.m4a`;
    }
    writeFileSync(`fixtures/captured/${key}.json`, JSON.stringify(r));
    await deleteReceipt(r.id);
    log(
      `\n■ ${key}  config ${r.configHash}  ${r.durationSec}s  map ${r.mappings.map((m) => `T${m.obsTrack}→#${m.streamIndex}`).join(" ")}`,
    );
    for (const [n] of rows) {
      const w = r.windows.find((x) => x.sourceId === id(n))!;
      log(
        `  ${n.padEnd(9)} meter ${w.exercise.peakDbfs} others ${w.exercise.othersPeakDbfs} |`,
        r.measurements
          .filter((m) => m.sourceId === id(n))
          .map((m) => `T${m.track} ${m.signal} ${m.rmsDbfs ?? "−∞"}`)
          .join(" | "),
        "|",
        r.checks
          .filter((c) => c.assertionId.startsWith(id(n)))
          .map((c) => c.verdict)
          .join(","),
      );
    }
  };
  const fix = async (only: string, choice: MonitorChoice) => {
    snap = await obs.snapshot();
    const plan = planPatch(
      snap,
      contract.filter((a) => a.sourceId === only),
      { [only]: choice },
    );
    const res = await obs.writeOperations(plan.operations, "apply");
    log(
      `\n→ apply ${plan.operations.map((o) => o.reason).join("; ")} : ${res.ok ? "readback matches" : "FAILED"}`,
    );
    if (!res.ok) throw new Error("apply failed");
    return plan.operations;
  };
  const undo = async (ops: Awaited<ReturnType<typeof fix>>, want: string) => {
    await obs.snapshot();
    const r = await obs.writeOperations(ops, "undo");
    log(
      `← undo: ${r.ok ? "readback matches" : "FAILED"}, config hash restored: ${r.snapshot?.configHash === want}`,
    );
    if (!r.ok || r.snapshot?.configHash !== want) throw new Error("undo failed");
  };

  const h0 = (await obs.snapshot()).configHash;
  await rehearse("baseline");
  let g = await fix(G, "both");
  await undo(g, h0); // prove undo before relying on apply
  g = await fix(G, "both");
  await rehearse("guest-both");
  await fix(K, "off");
  await rehearse("all-both");
  await raw.call("SetInputMute", { inputName: "Guest", inputMuted: true });
  await rehearse("regression-muted");
  await raw.call("SetInputMute", { inputName: "Guest", inputMuted: false });
  await setupScene(raw);
  await fix(K, "off");
  await rehearse("talkback-only");
  await fix(G, "off");
  await rehearse("all-off");
  await setupScene(raw);
  await fix(G, "off");
  await rehearse("guest-off");
  await setupScene(raw);
  const s = await raw.call("GetStreamStatus");
  log("\nstream ever active now:", s.outputActive);
  await obs.disconnect();
  await raw.disconnect();
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
