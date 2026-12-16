import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
export const btn = (p: Page, name: string | RegExp) => p.getByRole("button", { name }).first();
export const dlg = (p: Page) => p.getByRole("dialog");
export const title = (p: Page, t: string | RegExp) =>
  expect(p.getByRole("heading", { level: 1 })).toHaveText(t, { timeout: 30_000 });
export const status = (p: Page, name: string) => p.getByRole("region", { name, exact: true }).locator(".st");
export const say = async (p: Page, t: string) => {
  await p.getByLabel("Tell Cuegrade what you want").fill(t);
  await p.keyboard.press("Enter");
};
export const answer = (p: Page) => p.locator(".up");
/** A reload picks up where you left off, so start from a clean browser. */
const fresh = async (p: Page) => {
  await p.route("**/favicon.ico", (r) => r.fulfill({ status: 204 }));
  await p.goto("/icon.svg");
  await p.evaluate(() => localStorage.clear());
  await p.goto("/");
};
export const interview = async (p: Page) => {
  await fresh(p);
  await btn(p, /An interview/).click();
  await title(p, "Someone’s missing.");
};
export const stream = async (p: Page) => {
  await fresh(p);
  await btn(p, /A game stream/).click();
  await title(p, "Your game is silent.");
};
/** Fixes both faults of the interview sample and plays its captured check to the end. */
export async function prove(p: Page, headphones: "Yes, and record them" | "No, just record them") {
  await btn(p, "Put Guest back").click();
  await btn(p, headphones).click();
  await title(p, "Someone’s listening in.");
  await btn(p, "Take it off").click();
  await title(p, "Set. Now hear it for real.");
  await btn(p, "Record a check").click();
  await title(p, /Playing the check|recorded in OBS/);
  await title(p, "That’s everyone you asked for.");
}
export async function axe(p: Page) {
  await p.waitForTimeout(700);
  const r = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" ") + " | " + n.any[0]?.message)
          .slice(0, 4)
          .join("; ")}`,
    ),
  ).toEqual([]);
}
export const noOverflow = async (p: Page) =>
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
