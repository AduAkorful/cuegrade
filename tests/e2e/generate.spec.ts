/** The model is mocked in the browser here: these test how the interface handles good, broken and missing output, not live generation. */
import { expect, test, type Page } from "@playwright/test";
import { answer, btn, dlg, interview, say, title } from "./helpers";
type Body = {
  intent: string;
  repair?: { problems: string[] };
  context: { sources: { id: string; label: string }[] };
};
async function mock(p: Page, reply: (b: Body, n: number) => { status?: number; text: string }) {
  let n = 0;
  const seen: Body[] = [];
  await p.route("**/api/capabilities", (r) =>
    r.fulfill({ json: { model: { id: "mock-model", via: "a mock" } } }),
  );
  await p.route("**/api/generate", async (r) => {
    const b = r.request().postDataJSON() as Body;
    seen.push(b);
    const a = reply(b, n++);
    await r.fulfill({
      status: a.status ?? 200,
      body: a.text,
      headers: {
        "content-type": a.status ? "application/json" : "text/plain",
        "x-cuegrade-model": "mock-model",
      },
    });
  });
  return seen;
}
const id = (b: Body, label: string) => b.context.sources.find((s) => s.label === label)!.id;
const good = (b: Body) =>
  `root = Stage([], panel)\npanel = Panel("Mocked guest view", [c1, c2], "${id(b, "Guest")}")\nc1 = Why("${id(b, "Guest")}")\nc2 = FixRoute("${id(b, "Guest")}")`;

test("a generated panel is drawn with working controls, and only settings are sent", async ({ page }) => {
  const seen = await mock(page, (b) => ({ text: good(b) }));
  await interview(page);
  await say(page, "sort my guest out");
  await title(page, "Mocked guest view");
  expect(seen).toHaveLength(1);
  expect(JSON.stringify(seen)).not.toMatch(/obsUuid|\/home\/|password/i);
  await page.locator(".pan").getByRole("button", { name: "Put Guest back" }).click();
  await title(page, "Someone’s listening in.");
  await btn(page, "Details").click();
  await expect(dlg(page)).toContainText("Written by mock-model");
});
test("a track table never hides the fixes a request calls for", async ({ page }) => {
  await mock(page, (b) => ({
    text: `root = Stage([r1], panel, "Music gets track 2.")\nr1 = Requirement("${id(b, "Music")}", 2, "present")\npanel = Panel("Who goes where", [grid])\ngrid = TrackGrid(["${id(b, "Guest")}", "${id(b, "Host")}"])`,
  }));
  await interview(page);
  await say(page, "put my guest on track 3");
  await expect(btn(page, "Put Guest back")).toBeVisible();
  await expect(page.locator(".pan")).toHaveCount(0);
});
test("a broken program gets one repair", async ({ page }) => {
  const seen = await mock(page, (b) => ({
    text: b.repair ? good(b) : good(b).replace(/Why\("[^"]+"/, 'Why("src_invented"'),
  }));
  await interview(page);
  await say(page, "sort my guest out");
  await title(page, "Mocked guest view");
  expect(seen).toHaveLength(2);
  expect(seen[1]!.repair!.problems.join()).toContain("unknown source");
});
test("output that can't be repaired falls back to rules, and says so", async ({ page }) => {
  const seen = await mock(page, () => ({ text: "Sorry, I can't do that." }));
  await interview(page);
  await say(page, "keep talkback and music out");
  await expect(answer(page)).toContainText(/safety checks|no recording of that setup/);
  expect(seen).toHaveLength(2);
});
test("a provider outage falls back to rules, and says so", async ({ page }) => {
  await mock(page, () => ({
    status: 502,
    text: JSON.stringify({
      code: "PROVIDER",
      message: "The AI service had a problem. Try again.",
      retriable: true,
    }),
  }));
  await interview(page);
  await say(page, "remove the hiss");
  await expect(page.locator(".bar")).toContainText("Simple rules matched your words instead.");
});
test("your own setup asks before anything is sent, and names become stand-ins", async ({ page }) => {
  const seen = await mock(page, () => ({ text: 'root = Stage([], null, "Done.")' }));
  await page.goto("/");
  await btn(page, "import a setup").click();
  await page.getByLabel(/Scene collection/).setInputFiles("fixtures/obs/scene-collection.json");
  await btn(page, "Import setup").click();
  await say(page, "is Guest alright");
  await expect(dlg(page)).toContainText("Before the AI sees anything");
  expect(seen).toHaveLength(0);
  await btn(page, "Continue").click();
  await expect(answer(page)).toContainText("Done.");
  expect(seen).toHaveLength(1);
  expect(JSON.stringify(seen)).not.toMatch(/Guest|Host|Talkback/);
});
