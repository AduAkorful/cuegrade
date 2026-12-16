/** Records the streamer sample in the disposable OBS, using the app's own adapter, planner, runner and analyzer. */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import OBSWebSocket from "obs-websocket-js";
import { LiveObs } from "@/obs/live";
import { Rehearsal } from "@/live/rehearsal";
import { deleteReceipt, ffmpegKit, trackFile } from "../lib/ffmpeg-kit";
import { planPatch } from "@/engine/planner";
import {
  assertionId,
  type Assertion,
  type AudioSource,
  type Expectation,
  type PatchOperation,
  type Receipt,
  type TrackNo,
} from "@/domain/schemas";
import { SANDBOX_URL, sandboxPassword, setupScene } from "../obs/setup-scene";

const T = (...on: number[]) => Object.fromEntries([1, 2, 3, 4, 5, 6].map((t) => [String(t), on.includes(t)]));
/** The game is heard from the PC but not ticked for any recording track; the private call is on the main mix. */
const START: Record<string, ReturnType<typeof T>> = { Mic: T(1, 2), Game: T(), Music: T(1), Discord: T(1) };
/** The mic also starts 12 dB too quiet, so a sound change can be tested after the routing is right. */
const MIC_DB = -12,
  EQ = { sourceName: "Mic", filterName: "Cuegrade tone" };
async function setup(raw: OBSWebSocket) {
  await setupScene(raw); // also refuses any collection but the disposable one
  const sceneName = "Stream",
    { scenes } = await raw.call("GetSceneList");
  if (!scenes.some((s) => s.sceneName === sceneName)) await raw.call("CreateScene", { sceneName });
  await raw.call("SetCurrentProgramScene", { sceneName });
  const { inputs } = await raw.call("GetInputList"),
    { sceneItems } = await raw.call("GetSceneItemList", { sceneName });
  for (const [inputName, inputAudioTracks] of Object.entries(START)) {
    if (!inputs.some((i) => i.inputName === inputName))
      await raw.call("CreateInput", {
        sceneName,
        inputName,
        inputKind: "ffmpeg_source",
        sceneItemEnabled: true,
        inputSettings: {
          local_file: resolve(`fixtures/cues/${inputName.toLowerCase()}.wav`),
          is_local_file: true,
          looping: false,
          restart_on_activate: false,
          close_when_inactive: false,
          hw_decode: false,
        },
      });
    else if (!sceneItems.some((i) => i.sourceName === inputName))
      await raw.call("CreateSceneItem", { sceneName, sourceName: inputName, sceneItemEnabled: true });
    await raw.call("SetInputSettings", {
      inputName,
      inputSettings: { local_file: resolve(`fixtures/cues/${inputName.toLowerCase()}.wav`) },
      overlay: true,
    }); // reopens the file
    await raw.call("SetInputMute", { inputName, inputMuted: false });
    await raw.call("SetInputVolume", { inputName, inputVolumeDb: inputName === "Mic" ? MIC_DB : 0 });
    await raw.call("SetInputAudioMonitorType", { inputName, monitorType: "OBS_MONITORING_TYPE_NONE" });
    await raw.call("SetInputAudioTracks", { inputName, inputAudioTracks });
  }
}
const dropEq = async (raw: OBSWebSocket) => {
  const { filters } = await raw.call("GetSourceFilterList", { sourceName: "Mic" });
  if (filters.some((f) => f.filterName === EQ.filterName)) await raw.call("RemoveSourceFilter", EQ);
};
async function main() {
  const raw = new OBSWebSocket();
  await raw.connect(SANDBOX_URL, sandboxPassword());
  await setup(raw);
  await dropEq(raw);
  await new Promise((r) => setTimeout(r, 1500));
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
    ["Mic", "present", "present", "absent"],
    ["Game", "present", "absent", "present"],
    ["Music", "present", "absent", "absent"],
    ["Discord", "absent", "absent", "absent"],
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
  const rehearse = async (key: string, want: number) => {
    snap = await obs.snapshot();
    let r!: Receipt;
    const run = new Rehearsal(obs, snap, contract, "Gameplay without the private call", "cuegrade", {
      ...ffmpegKit,
      save: async (...a) => (r = await ffmpegKit.save(...a)),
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
    const failed = r.checks.filter((c) => c.verdict === "fail").length,
      unknown = r.checks.filter((c) => c.verdict === "unknown").length;
    console.log(`■ ${key} ${r.durationSec}s failed ${failed} unknown ${unknown}`);
    for (const [n] of rows) {
      const w = r.windows.find((x) => x.sourceId === id(n))!;
      console.log(
        `  ${n.padEnd(8)} ${w.startSec}-${w.endSec} meter ${w.exercise.peakDbfs} |`,
        r.measurements
          .filter((m) => m.sourceId === id(n))
          .map((m) => `T${m.track} ${m.signal} ${m.rmsDbfs ?? "−∞"}`)
          .join(" | "),
      );
    }
    if (failed !== want || unknown) throw new Error(`${key}: expected ${want} failures`);
  };
  const fix = async (n: string) => {
    snap = await obs.snapshot();
    const p = planPatch(
        snap,
        contract.filter((a) => a.sourceId === id(n)),
        {},
      ),
      w = await obs.writeOperations(p.operations, "apply");
    console.log("→", p.operations.map((o) => o.reason).join("; "), w.ok ? ": readback matches" : ": FAILED");
    if (!w.ok || !p.operations.length) throw new Error("apply failed");
  };
  await rehearse("stream-baseline", 3);
  await fix("Game");
  await rehearse("stream-game", 1);
  await fix("Discord");
  await rehearse("stream-both", 0);
  // Sound changes go through the same typed, read-back writes the app uses.
  const sound = async (op: (mic: AudioSource) => PatchOperation) => {
    snap = await obs.snapshot();
    const o = op(snap.sources.find((s) => s.name === "Mic")!),
      w = await obs.writeOperations([o], "apply");
    console.log(
      "→",
      o.field,
      JSON.stringify(o.before),
      "to",
      JSON.stringify(o.after),
      w.ok ? ": readback matches" : ": FAILED",
    );
    if (!w.ok) throw new Error("sound change failed");
  };
  await sound((m) => ({
    field: "volume",
    sourceId: m.id,
    before: m.volumeDb!,
    after: 0,
    reason: "raise the mic",
  }));
  await rehearse("stream-loud", 0);
  await sound((m) => ({
    field: "tone",
    sourceId: m.id,
    before: m.tone ?? null,
    after: { low: 5, mid: 0, high: -4, on: true },
    reason: "warm the mic",
  }));
  await rehearse("stream-warm", 0);
  await dropEq(raw);
  await setup(raw);
  await fix("Discord");
  await rehearse("stream-discord", 2);
  await setupScene(raw);
  console.log("stream ever active now:", (await raw.call("GetStreamStatus")).outputActive);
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
