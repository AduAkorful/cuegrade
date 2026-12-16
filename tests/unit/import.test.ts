import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importSetup, parseIni } from "@/obs/import";
import { captured } from "../helpers";
const scene = readFileSync("fixtures/obs/scene-collection.json", "utf8"),
  ini = readFileSync("fixtures/obs/basic.ini", "utf8");
const edit = (f: (j: any) => void) => {
  const j = JSON.parse(scene);
  f(j);
  return JSON.stringify(j);
};

describe("import", () => {
  it("reads a genuine OBS 32 export the same way the live connection does", () => {
    const i = importSetup(scene, ini),
      live = captured("baseline").snapshot;
    const pick = (s: typeof i) =>
      s.sources
        .map(({ id, name, active, muted, volumeDb, monitor, tracks }) => ({
          id,
          name,
          active,
          muted,
          volumeDb,
          monitor,
          tracks,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
    expect(pick(i)).toEqual(pick(live));
    expect(i.recording.selectedTracks).toEqual([1, 2, 3]);
    expect(i.profile).toBe("Cuegrade Test");
    expect(i.mode).toBe("imported");
    expect(i.configHash).toBe(live.configHash);
  });
  it("leaves recording unknown without a profile", () => {
    const i = importSetup(scene);
    expect(i.recording).toMatchObject({ mode: "unknown", selectedTracks: null });
    expect(i.warnings.join()).toMatch(/No profile/);
  });
  it("converts track masks, ignoring higher bits", () =>
    expect(importSetup(scene, ini.replace("RecTracks=7", "RecTracks=37")).recording.selectedTracks).toEqual([
      1, 3, 6,
    ]));
  it("marks simple mode unsupported", () =>
    expect(importSetup(scene, ini.replace("Mode=Advanced", "Mode=Simple")).recording).toMatchObject({
      mode: "other",
      selectedTracks: null,
    }));
  it("keeps missing fields unknown", () => {
    const g = importSetup(
      edit((j) => {
        delete j.sources[1].muted;
        delete j.sources[1].mixers;
        delete j.sources[1].monitoring_type;
        delete j.sources[1].volume;
      }),
      ini,
    ).sources.find((s) => s.name === "Guest")!;
    expect(g).toMatchObject({ muted: null, volumeDb: null, monitor: "unknown", tracks: { 1: null } });
  });
  it("follows hidden items, nested scenes and push-to-talk", () => {
    const i = importSetup(
      edit((j) => {
        const it = j.sources.find((s: any) => s.name === "Interview").settings.items;
        it[0].visible = false;
        j.sources[2]["push-to-talk"] = true;
        const other = j.sources.find((s: any) => s.name === "Scene");
        other.settings.items = [it.pop()];
        it.push({ name: "Scene", source_uuid: other.uuid, visible: true });
      }),
      ini,
    );
    const by = (n: string) => i.sources.find((s) => s.name === n)!;
    expect(by("Host").active).toBe("no");
    expect(by("Music").muted).toBeNull();
    expect(by("Talkback").active).toBe("yes");
  });
  it("gives clear errors for bad files", () => {
    expect(() => importSetup("{nope")).toThrow(/valid JSON/);
    expect(() => importSetup('{"a":1}')).toThrow(/scene collection/);
    expect(() => importSetup(scene, "what")).toThrow(/profile file/);
    expect(() => importSetup(scene, "[A]\nb=1")).toThrow(/OBS profile/);
    expect(() => importSetup('{"schemaVersion":2}')).toThrow(/different version/);
    expect(() => importSetup(`"${"x".repeat(6e6)}"`)).toThrow(/too large/);
  });
  it("keeps no paths, settings or keys", () => {
    const i = JSON.stringify(
      importSetup(
        edit((j) => {
          j.sources[0].settings.local_file = "/home/someone/secret.wav";
          j.sources[0].settings.key = "live_123";
        }),
        ini + "\n[Stream]\nkey=abc_secret",
      ),
    );
    expect(i).not.toMatch(/secret|live_123|\/media|\/recordings/);
  });
  it("is safe from prototype keys", () => {
    parseIni("[__proto__]\npolluted=1");
    expect(({} as any).polluted).toBeUndefined();
  });
  it("re-opens its own snapshots as imported, with a recomputed hash", () => {
    const s = importSetup(JSON.stringify({ ...captured("baseline").snapshot, configHash: "fake" }));
    expect(s.mode).toBe("imported");
    expect(s.configHash).toBe(captured("baseline").configHash);
  });
});
