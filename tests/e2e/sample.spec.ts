import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { answer, axe, btn, dlg, interview, noOverflow, prove, say, status, stream, title } from "./helpers";

test("interview: find the missing guest, fix, check, compare, save and export", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await interview(page);
  await expect(status(page, "Guest")).toHaveText("Not on the recording");
  await expect(status(page, "Talkback")).toHaveText("On the recording");
  await expect(btn(page, "Save this check")).toHaveCount(0);
  await prove(page, "kept");
  for (const n of ["Host", "Guest", "Music"]) await expect(status(page, n)).toHaveText("✓ Heard");
  await expect(status(page, "Talkback")).toHaveText("✓ Silent");
  // Before and after are two real files, switched at the same moment.
  await btn(page, "Play the recording").click();
  await expect(btn(page, "Pause")).toBeVisible();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Before", exact: true }).click();
  await title(page, "This is how it was.");
  await expect(status(page, "Guest")).toHaveText("Not on the recording");
  await expect(btn(page, "Pause")).toBeVisible();
  await page.getByRole("button", { name: "After", exact: true }).click();
  await btn(page, "Pause").click();
  await expect(page.locator(".fl [role=alert]")).toHaveCount(0);
  await btn(page, "Details").click();
  await expect(dlg(page)).toContainText("not in your OBS");
  const dl = page.waitForEvent("download");
  await btn(page, "Save as a report").click();
  const md = await readFile((await (await dl).path())!, "utf8");
  expect(md).toContain("| Guest | 3 | Heard | Pass |");
  expect(md).toContain("Sample data");
  await page.keyboard.press("Escape");
  await btn(page, "Save this check").click();
  await dlg(page).getByLabel("Name").fill("Friday interview");
  await btn(page, "Save check").click();
  await btn(page, "Start over").click();
  await page.reload();
  await page.getByRole("button", { name: "Friday interview", exact: true }).click();
  await title(page, "That’s everyone you asked for.");
  expect(errors).toEqual([]);
});
test("headphones off is also covered by a real capture", async ({ page }) => {
  await interview(page);
  await prove(page, "dropped");
});
test("a change can be undone, and the old result never counts for new settings", async ({ page }) => {
  await interview(page);
  await prove(page, "kept");
  await page.locator(".want").getByRole("button", { name: "Talkback" }).click();
  await expect(btn(page, "Save this check")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("That’s everyone you asked for.");
  await interview(page);
  await btn(page, "Take it off").click();
  await expect(answer(page)).toContainText("your OBS wasn’t touched");
  await answer(page).getByRole("button", { name: "Undo" }).click();
  await expect(status(page, "Talkback")).toHaveText("On the recording");
});
test("a setup nobody recorded gets no invented result", async ({ page }) => {
  await interview(page);
  await page.locator(".want").getByRole("button", { name: "Music" }).click();
  await expect(answer(page)).toContainText("never recorded that way");
  await answer(page).getByRole("button", { name: "Undo", exact: true }).click();
  await title(page, "Someone’s missing.");
});
test("game stream: fix, hear it's quiet, level it, shape the tone", async ({ page }) => {
  await stream(page);
  await btn(page, "Put Game back").click();
  await title(page, "Your private call is in here.");
  await btn(page, "Take it off").click();
  await btn(page, "Record a check").click();
  await title(page, "All there. But Mic is quiet.");
  await btn(page, "Level it").click();
  await btn(page, "Hear it").click();
  await page.waitForTimeout(600);
  await btn(page, "Turn Mic up").click();
  await expect(answer(page)).toContainText("from −12 to 0 dB");
  await btn(page, "Record a check").click();
  await title(page, "Better? You decide.");
  await btn(page, "Change the tone").click();
  await btn(page, "Use this sound").click();
  await expect(answer(page)).toContainText("low +5 dB, mid 0 dB, high −4 dB");
  await btn(page, "Record a check").click();
  await title(page, "Better? You decide.");
  await say(page, "why is discord missing");
  await title(page, "How Discord is set up");
  await page.keyboard.press("Escape");
  await title(page, "Better? You decide.");
});
test("plain requests work without a model, and say so", async ({ page }) => {
  await interview(page);
  await say(page, "add some reverb to my voice");
  await title(page, "No reverb in OBS");
  await expect(page.locator(".cant")).toContainText("OBS has no reverb.");
  // The answer can be read as the program that drew it, and closed again.
  await btn(page, "Program").click();
  await expect(page.locator(".code pre")).toContainText('CantDo("reverb"');
  await expect(page.locator(".code pre")).toContainText("// Host");
  await page.keyboard.press("Escape");
  await expect(page.locator(".code")).toHaveCount(0);
  await btn(page, "Make Host sound warmer").click();
  await title(page, "Warm up Host's voice");
  await btn(page, "Close").click();
  await say(page, "make it good");
  await expect(answer(page)).toContainText("I’m not sure what you want changed.");
  for (const b of await answer(page).getByRole("button").all())
    expect((await b.textContent())!.trim()).not.toBe("");
  await btn(page, "Start over").click();
  await say(page, "Gameplay with my mic, but not my Discord call");
  await btn(page, /a game stream/).click();
  await title(page, "Your game is silent.");
});
test("import a real OBS export, explain the fix, and never offer to write", async ({ page }) => {
  await page.goto("/");
  await btn(page, "import a setup").click();
  await page.getByLabel(/Scene collection/).setInputFiles("fixtures/obs/scene-collection.json");
  await page.getByLabel(/Profile settings/).setInputFiles("fixtures/obs/basic.ini");
  await btn(page, "Import setup").click();
  await expect(page.getByText("Imported setup.")).toBeVisible();
  await say(page, "Record host and guest but not talkback");
  await expect(page.locator(".pic")).toContainText("To fix it in OBS:");
  for (const n of ["Take it off", "Put Guest back", "and take Guest out of my headphones", "Record a check"])
    await expect(page.getByRole("button", { name: n, exact: true })).toHaveCount(0);
});
test("a bad import explains itself", async ({ page }) => {
  await page.goto("/");
  await btn(page, "import a setup").click();
  await page
    .getByLabel(/Scene collection/)
    .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{nope") });
  await btn(page, "Import setup").click();
  await expect(dlg(page).getByRole("alert")).toContainText("valid JSON");
});
test("OBS that isn't running, or isn't on this computer, is explained", async ({ page }) => {
  await page.goto("/");
  await btn(page, "Connect OBS").click();
  await dlg(page).getByText("Address").click();
  const url = dlg(page).getByLabel(/changed the port/),
    alert = dlg(page).getByRole("alert"),
    go = dlg(page).getByRole("button", { name: "Connect", exact: true });
  await url.fill("ws://127.0.0.1:4999");
  await go.click();
  await expect(alert).toBeVisible();
  for (const bad of ["ws://10.0.0.5:4455", "ws://example.com:4455", "ws://127.0.0.1@evil.example"]) {
    await url.fill(bad);
    await go.click();
    await expect(alert).toContainText(/this computer/i);
  }
});
test("keyboard alone can fix, check and close", async ({ page }) => {
  await interview(page);
  await btn(page, "Put Guest back").focus();
  await page.keyboard.press("Enter");
  await title(page, "Someone’s listening in.");
  await btn(page, "Details").focus();
  await page.keyboard.press("Enter");
  await expect(dlg(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);
  await expect(btn(page, "Details")).toBeFocused();
});
for (const [w, h] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
] as const)
  test(`accessible and contained at ${w}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: w, height: h });
    const look = async (n: string) => {
      await axe(page);
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath(`${n}.png`) });
    };
    await page.goto("/");
    await look("start");
    await btn(page, "Connect OBS").click();
    await look("connect");
    await page.keyboard.press("Escape");
    await btn(page, "How it works").click();
    await look("about");
    await interview(page);
    await look("missing");
    await say(page, "why is my guest missing");
    await look("route");
    await page.keyboard.press("Escape");
    await prove(page, "kept");
    await look("proven");
    await page
      .locator(".want")
      .getByRole("button", { name: /in one mix/ })
      .click();
    await look("tracks");
    await btn(page, "Details").click();
    await look("details");
    await stream(page);
    await say(page, "make my mic warmer");
    await look("tone");
  });
test("who is this: name a vague source, use it everywhere, and go back", async ({ page }) => {
  const file = readFileSync("fixtures/obs/scene-collection.json", "utf8")
    .replaceAll('"Host"', '"Mic/Aux"')
    .replaceAll('"Guest"', '"Audio Input Capture 2"');
  const load = async () => {
    await btn(page, "import a setup").click();
    await page
      .getByLabel(/Scene collection/)
      .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(file) });
    await btn(page, "Import setup").click();
    await expect(page.getByText("Imported setup.")).toBeVisible();
  };
  const region = (name: string) => page.getByRole("region", { name, exact: true });
  await page.goto("/");
  await load();
  // Only the source whose name says nothing is asked about.
  await expect(page.getByText("Who is this?")).toHaveCount(1);
  await axe(page);
  await btn(page, /Who is this\? Audio Input Capture 2/).click();
  await axe(page);
  await region("Audio Input Capture 2").getByRole("button", { name: "Guest", exact: true }).click();
  await expect(region("Guest")).toContainText("Audio Input Capture 2 in OBS");
  await expect(page.getByText("Who is this?")).toHaveCount(0);
  await say(page, "record my guest but not talkback");
  // The steps name what the person will see in OBS.
  await expect(page.locator(".pic")).toContainText("Audio Input Capture 2");

  await btn(page, /Rename Guest/).click();
  await page.getByLabel("Or type a name").fill("Dave");
  await btn(page, "Save").click();
  await expect(region("Dave")).toBeVisible();
  await page.reload();
  await expect(region("Dave")).toBeVisible();
  await btn(page, "Start over").click();
  await load();
  await expect(region("Dave")).toBeVisible();
  await btn(page, /Rename Dave/).click();
  await btn(page, /Use the OBS name/).click();
  await expect(region("Audio Input Capture 2")).toBeVisible();
});
