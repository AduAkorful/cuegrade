import { expect, test, type Page } from "@playwright/test";
import OBSWebSocket from "obs-websocket-js";
import { readdir, stat } from "node:fs/promises";
import { SANDBOX_URL, sandboxPassword, setupScene } from "../../scripts/obs/setup-scene";

const obs = new OBSWebSocket(),
  DIR = ".obs-sandbox/recordings";
const guest = async () => {
  const { inputAudioTracks: t } = await obs.call("GetInputAudioTracks", { inputName: "Guest" }),
    { monitorType } = await obs.call("GetInputAudioMonitorType", { inputName: "Guest" }),
    { inputMuted } = await obs.call("GetInputMute", { inputName: "Guest" });
  return {
    tracks: Object.entries(t)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .join(),
    monitorType,
    inputMuted,
  };
};
const BROKEN = { tracks: "1", monitorType: "OBS_MONITORING_TYPE_MONITOR_ONLY", inputMuted: false };
const volume = async (inputName: string) =>
  Math.round((await obs.call("GetInputVolume", { inputName })).inputVolumeDb * 10) / 10;
const filters = async (sourceName: string) =>
  (await obs.call("GetSourceFilterList", { sourceName })).filters as {
    filterName: string;
    filterKind: string;
    filterSettings: Record<string, number>;
  }[];
const recording = async () => (await obs.call("GetRecordStatus")).outputActive;
const newest = async () => {
  const all = await Promise.all(
    (await readdir(DIR))
      .filter((f) => f.endsWith(".mkv"))
      .map(async (f) => ({ path: `${DIR}/${f}`, s: await stat(`${DIR}/${f}`) })),
  );
  return all.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)[0]!.path;
};
const b = (p: Page, n: string | RegExp) => p.getByRole("button", { name: n }).first(),
  dlg = (p: Page) => p.getByRole("dialog"),
  h1 = (p: Page, t: string | RegExp) =>
    expect(p.getByRole("heading", { level: 1 })).toHaveText(t, { timeout: 20_000 });
const say = async (p: Page, t: string) => {
  await p.getByLabel("Tell Cuegrade what you want").fill(t);
  await p.keyboard.press("Enter");
};
const block = (p: Page, n: string) => p.getByRole("region", { name: n, exact: true });
async function connect(p: Page, password = sandboxPassword()) {
  await p.goto("/");
  await b(p, "Connect OBS").click();
  await dlg(p).getByText("Address").click();
  await dlg(p)
    .getByLabel(/changed the port/)
    .fill(SANDBOX_URL);
  await dlg(p).getByLabel("Password").fill(password);
  await dlg(p).getByRole("button", { name: "Connect", exact: true }).click();
}
const ready = async (p: Page) => {
  await connect(p);
  await expect(p.getByText(/Connected to OBS/)).toBeVisible();
};
/** Records for real, then opens the file OBS wrote, the way a person would when no folder has been chosen. */
async function check(p: Page) {
  await b(p, /record a check/i).click();
  await dlg(p).getByRole("button", { name: "Record now" }).click();
  await expect(dlg(p)).toHaveCount(0);
  await expect.poll(recording).toBe(true);
  const open = p.locator(".sheet input[type=file]");
  await open.waitFor({ state: "attached", timeout: 90_000 });
  expect(await recording()).toBe(false);
  await open.setInputFiles(await newest());
  await expect(open).toHaveCount(0, { timeout: 60_000 });
}
test.beforeAll(async () => {
  await obs.connect(SANDBOX_URL, sandboxPassword());
});
test.beforeEach(async () => {
  for (const f of await filters("Host").catch(() => []))
    if (f.filterName.startsWith("Cuegrade"))
      await obs.call("RemoveSourceFilter", { sourceName: "Host", filterName: f.filterName });
  await setupScene(obs);
});
test.afterAll(async () => {
  await setupScene(obs).catch(() => {});
  await obs.disconnect();
});

test("real OBS: prove it broken, fix it, prove it fixed, then undo", async ({ page }, info) => {
  const shot = (n: string) => page.screenshot({ path: info.outputPath(`${n}.png`) });
  let streamed = false;
  obs.on("StreamStateChanged", () => {
    streamed = true;
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await connect(page, "wrong-password");
  await expect(dlg(page).getByRole("alert")).toBeVisible();
  await dlg(page).getByLabel("Password").fill(sandboxPassword());
  await dlg(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText(/Connected to OBS/)).toBeVisible();
  expect(await guest()).toEqual(BROKEN);
  await shot("1-connected");
  await say(page, "Record host, guest and music but not talkback. Keep host and guest on their own tracks");
  await expect(page.locator(".want")).toContainText("plus Host and Guest alone, without Talkback");
  expect(await guest()).toEqual(BROKEN);
  await shot("2-asked");
  // The exact change is on the button, and only that change is written.
  await b(page, "Put Guest back").click();
  await shot("3-route");
  await b(page, "Yes, and record them").click();
  await expect(page.locator(".ans")).toContainText("Monitor Only to Monitor and Output");
  expect(await guest()).toEqual({
    tracks: "1,3",
    monitorType: "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT",
    inputMuted: false,
  });
  await b(page, "Take it off").click();
  await h1(page, "Ready. Now hear it for real.");
  await shot("4-set");
  await check(page);
  await h1(page, "That’s everyone you asked for.");
  await expect(block(page, "Guest").locator(".st")).toHaveText("✓ Heard");
  await expect(block(page, "Talkback").locator(".st")).toHaveText("✓ Silent");
  await shot("5-proven");
  await b(page, "Details").click();
  await expect(dlg(page).locator("td.pass")).toHaveCount(await dlg(page).locator("tbody tr").count());
  await page.keyboard.press("Escape");
  await b(page, "Play the recording").click();
  await page.waitForTimeout(1200);
  await expect(b(page, "Pause")).toBeVisible();
  await expect(page.locator(".fl [role=alert]")).toHaveCount(0);
  await b(page, "Pause").click();
  // A change made inside OBS is noticed, and the old result stops counting.
  await obs.call("SetInputMute", { inputName: "Guest", inputMuted: true });
  await expect(page.locator(".ans")).toContainText(/Changed in OBS/, { timeout: 12_000 });
  await expect(b(page, "Save this check")).toHaveCount(0);
  await shot("6-changed");
  await b(page, "Put Guest back").click();
  await expect.poll(async () => (await guest()).inputMuted).toBe(false);
  await page.locator(".ans").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".ans")).toContainText("OBS is back to how it was");
  expect((await guest()).inputMuted).toBe(true);
  expect(errors).toEqual([]);
  expect(streamed).toBe(false);
  expect((await obs.call("GetStreamStatus")).outputActive).toBe(false);
  expect(await recording()).toBe(false);
});

test("a recording of the broken setup fails, and the app says who is missing", async ({ page }, info) => {
  await ready(page);
  await say(page, "Record host and guest but not talkback");
  await b(page, "Take it off").click();
  await expect(page.locator(".ans")).toContainText("Unticks track 1 for Talkback");
  await b(page, "Put Guest back").click();
  await b(page, "No, just record them").click();
  await h1(page, /Now hear it for real/);
  // Broken behind the app's back while it records: the settings look right, the recording doesn't.
  await b(page, /record a check/i).click();
  await dlg(page).getByRole("button", { name: "Record now" }).click();
  await expect.poll(recording).toBe(true);
  await obs.call("SetInputAudioMonitorType", {
    inputName: "Guest",
    monitorType: "OBS_MONITORING_TYPE_MONITOR_ONLY",
  });
  const open = page.locator(".sheet input[type=file]"),
    err = page.locator(".sheet [role=alert]");
  await expect(open.or(err).first()).toBeAttached({ timeout: 90_000 });
  if (await open.count()) {
    await open.setInputFiles(await newest());
    await expect(open).toHaveCount(0, { timeout: 60_000 });
  }
  await page.screenshot({ path: info.outputPath("broken.png") });
  await expect(b(page, "Save this check")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("That’s everyone you asked for.");
  expect(await recording()).toBe(false);
});

test("level and tone are written, read back, measured and undone", async ({ page }, info) => {
  await obs.call("SetInputVolume", { inputName: "Host", inputVolumeDb: -14 });
  await ready(page);
  await say(page, "Record host and music but not guest or talkback");
  await b(page, "Take it off").click();
  await h1(page, "Ready. Now hear it for real.");
  await check(page);
  await h1(page, "All there. But Host is quiet.");
  await b(page, "Level it").click();
  await page.screenshot({ path: info.outputPath("level.png") });
  await b(page, "Turn Host up").click();
  await expect(page.locator(".ans")).toContainText("Moves Host’s volume");
  const up = await volume("Host");
  expect(up).toBeGreaterThan(-14);
  expect(up).toBeLessThanOrEqual(0);
  await check(page);
  await h1(page, "Better? You decide.");
  await say(page, "Make host sound warmer");
  await b(page, "Use this sound").click();
  await expect(page.locator(".ans")).toContainText("Adds an equalizer on Host");
  const eq = (await filters("Host")).filter((f) => f.filterName.startsWith("Cuegrade"));
  expect(eq).toHaveLength(1);
  expect(eq[0]!.filterSettings).toMatchObject({ low: 5, high: -4 });
  await page.locator(".ans").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".ans")).toContainText("OBS is back to how it was");
  expect((await filters("Host")).filter((f) => f.filterName.startsWith("Cuegrade"))).toHaveLength(0);
  expect(await volume("Host")).toBe(up);
});

test("stopping ends only Cuegrade's recording, and a setup changed underneath blocks the write", async ({
  page,
}) => {
  await ready(page);
  await say(page, "Record host and guest");
  await b(page, /Put Guest back/).waitFor();
  // Changed in OBS a moment before the click, so the page hasn't seen it yet.
  await b(page, "Put Guest back").click();
  await obs.call("SetInputVolume", { inputName: "Music", inputVolumeDb: -6 });
  await b(page, "Yes, and record them").click();
  await expect(page.locator(".ans")).toContainText(/changed in OBS/i);
  expect(await guest()).toEqual(BROKEN);
  await b(page, "Put Guest back").click();
  await b(page, "Yes, and record them").click();
  await expect.poll(async () => (await guest()).monitorType).toBe("OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT");
  await b(page, /record a check/i).click();
  await dlg(page).getByRole("button", { name: "Record now" }).click();
  await expect.poll(recording).toBe(true);
  await page.waitForTimeout(1500);
  await b(page, "Stop the check").click();
  await expect(page.locator(".ans")).toContainText("OBS isn’t recording", { timeout: 15_000 });
  expect(await recording()).toBe(false);
  // A recording someone else started is never stopped.
  await obs.call("StartRecord");
  await expect.poll(recording).toBe(true);
  await b(page, /record a check/i).click();
  await dlg(page).getByRole("button", { name: "Record now" }).click();
  await expect(dlg(page).getByRole("alert")).toBeVisible();
  expect(await recording()).toBe(true);
  await obs.call("StopRecord");
  await expect.poll(recording).toBe(false);
});

test("a recording made by hand is measured the same way", async ({ page }) => {
  // The file the first test recorded: quiet, then Host from about 3.4 s. Made by OBS, opened by a person.
  const file = (
    await Promise.all(
      (await readdir(DIR))
        .filter((f) => f.endsWith(".mkv"))
        .map(async (f) => ({ path: `${DIR}/${f}`, s: await stat(`${DIR}/${f}`) })),
    )
  )
    .filter((x) => x.s.size > 4_000_000)
    .sort((a, c) => c.s.mtimeMs - a.s.mtimeMs)[0]!.path;
  await page.goto("/");
  await b(page, "import a setup").click();
  await page.getByLabel(/Scene collection/).setInputFiles("fixtures/obs/scene-collection.json");
  await page.getByLabel(/Profile settings/).setInputFiles("fixtures/obs/basic.ini");
  await b(page, "Import setup").click();
  await expect(page.getByText("Imported setup.")).toBeVisible();
  await b(page, /record/i).waitFor();
  await page.getByRole("button", { name: "Check a recording" }).click();
  await dlg(page).locator("input[type=file]").setInputFiles(file);
  await expect(dlg(page).getByText("1. Match the tracks")).toBeVisible({ timeout: 30_000 });
  await expect(dlg(page).getByRole("combobox").first()).toHaveValue("1");
  const names = await dlg(page).locator(".marks > div > label:first-child").allTextContents(),
    at: Record<string, [string, string]> = { "Quiet moment": ["0.3", "1.8"], Host: ["3.4", "7"] };
  let free = 8;
  for (const n of names) {
    const [x, y] = at[n] ?? [String(free), String((free += 2))];
    await dlg(page).getByLabel(`${n} start in seconds`).fill(x);
    await dlg(page).getByLabel(`${n} end in seconds`).fill(y);
  }
  await dlg(page).getByRole("button", { name: "Check this recording" }).click();
  await expect(dlg(page)).toHaveCount(0, { timeout: 30_000 });
  await b(page, "Details").click();
  await expect(
    dlg(page)
      .locator("tbody tr")
      .filter({ hasText: /^Host1/ }),
  ).toContainText("Pass");
});

test("real OBS: a label hears the source, changes the words, and renames nothing in OBS", async ({
  page,
}) => {
  const names = async () =>
    ((await obs.call("GetInputList")).inputs as { inputName: string }[]).map((i) => i.inputName).sort();
  const before = await names();
  await ready(page);
  await b(page, /Rename Music/).click();
  const bar = block(page, "Music").locator(".hearing i"),
    width = () => bar.evaluate((e) => Number(/scaleX\(([\d.]+)\)/.exec(e.style.transform)?.[1] ?? 0));
  await obs.call("TriggerMediaInputAction", {
    inputName: "Music",
    mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
  });
  await expect.poll(width, { timeout: 8000, intervals: [100] }).toBeGreaterThan(0.3);
  await page.getByLabel("Or type a name").fill("Theme tune");
  await b(page, "Save").click();
  await b(page, /Rename Guest/).click();
  await page.getByLabel("Or type a name").fill("Dave");
  await b(page, "Save").click();
  expect(await names()).toEqual(before);
  // Writes still reach the right source, and the page doesn't mistake a label for a change in OBS.
  await say(page, "Record host, guest and music but not talkback");
  await b(page, "Put Dave back").click();
  await b(page, "Yes, and record them").click();
  await expect(page.locator(".ans")).toContainText("Switches Dave from Monitor Only to Monitor and Output");
  expect((await guest()).monitorType).toBe("OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT");
  await b(page, "Take it off").click();
  await check(page);
  await h1(page, "That’s everyone you asked for.");
  await expect(block(page, "Dave").locator(".st")).toHaveText("✓ Heard");
  await expect(block(page, "Theme tune").locator(".st")).toHaveText("✓ Heard");
  // Relabelling afterwards changes the words, not the result.
  await b(page, /Rename Dave/).click();
  await block(page, "Dave").getByRole("button", { name: "Guest", exact: true }).click();
  await expect(block(page, "Guest").locator(".st")).toHaveText("✓ Heard");
  await h1(page, "That’s everyone you asked for.");
  expect(await names()).toEqual(before);
});

test("real OBS: every filter and source setting is written, read back, and undone", async ({
  page,
}, info) => {
  const shot = (n: string) => page.screenshot({ path: info.outputPath(`${n}.png`) });
  const kinds = async (n: string) => (await filters(n)).map((f) => f.filterKind).sort();
  const apply = async (request: string, n: string) => {
    await say(page, request);
    await expect(page.locator(".pan .ops li").first()).toBeVisible();
    await shot(`${n}-ask`);
    await b(page, "Apply in OBS").click();
    await expect(page.locator(".ans")).toContainText("Done in OBS, and read back");
  };
  const undo = async () => {
    await b(page, "Undo").click();
    await expect(page.locator(".ans")).toContainText("Undone");
  };
  await ready(page);
  await apply("Remove the background noise on Host, add a gate and a limiter to Host", "noise");
  expect(await kinds("Host")).toEqual(["limiter_filter", "noise_gate_filter", "noise_suppress_filter_v2"]);
  // Noise is cleaned first and the limiter sits last.
  const order = (await filters("Host")).map((f) => f.filterKind);
  expect(order[0]).toBe("noise_suppress_filter_v2");
  expect(order[2]).toBe("limiter_filter");
  await shot("noise-done");
  await apply("turn off the noise removal on Host", "noise-off");
  expect(await kinds("Host")).toEqual(["limiter_filter", "noise_gate_filter"]);
  await undo();
  expect(await kinds("Host")).toEqual(["limiter_filter", "noise_gate_filter", "noise_suppress_filter_v2"]);

  await apply("Even out Guest, expander, bring up the whisper parts and flip the polarity on Guest", "guest");
  expect(await kinds("Guest")).toEqual([
    "compressor_filter",
    "expander_filter",
    "invert_polarity_filter",
    "upward_compressor_filter",
  ]);
  await undo();
  expect(await kinds("Guest")).toEqual([]);

  await apply("Lower the Music when Host talks", "duck");
  expect((await filters("Music"))[0]).toMatchObject({
    filterKind: "compressor_filter",
    filterSettings: { sidechain_source: "Host" },
  });
  await apply("boost Guest", "boost");
  expect(await kinds("Guest")).toEqual(["gain_filter"]);
  await undo();

  await apply("Mute Music", "mute");
  expect((await obs.call("GetInputMute", { inputName: "Music" })).inputMuted).toBe(true);
  await undo();
  expect((await obs.call("GetInputMute", { inputName: "Music" })).inputMuted).toBe(false);
  await apply("Delay Guest by 120 ms", "delay");
  expect((await obs.call("GetInputAudioSyncOffset", { inputName: "Guest" })).inputAudioSyncOffset).toBe(120);
  await undo();
  expect((await obs.call("GetInputAudioSyncOffset", { inputName: "Guest" })).inputAudioSyncOffset).toBe(0);
  await apply("Put the Music to the left", "balance");
  expect((await obs.call("GetInputAudioBalance", { inputName: "Music" })).inputAudioBalance).toBe(0);
  await undo();
  expect((await obs.call("GetInputAudioBalance", { inputName: "Music" })).inputAudioBalance).toBe(0.5);

  // Someone's own filter is adjusted or switched off, never removed.
  await obs.call("CreateSourceFilter", {
    sourceName: "Guest",
    filterName: "My NS",
    filterKind: "noise_suppress_filter_v2",
    filterSettings: { method: "speex", suppress_level: -7 },
  });
  // The screen notices by itself.
  await expect(page.locator(".ans")).toContainText("Guest is now with different filters");
  await say(page, "turn off the noise removal on Guest");
  await expect(page.locator(".pan")).toContainText("You already have “My NS” here");
  await b(page, "Apply in OBS").click();
  await expect(page.locator(".ans")).toContainText("Done in OBS");
  expect(await filters("Guest")).toMatchObject([
    { filterName: "My NS", filterEnabled: false, filterSettings: { suppress_level: -7 } },
  ]);
});
