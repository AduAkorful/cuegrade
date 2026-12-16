import { expect, test } from "@playwright/test";
const body = { intent: "x", context: {} };
test("the server has no way to reach OBS or files", async ({ request }) => {
  for (const a of ["status", "snapshot", "receipts", "log", "media/a/1"])
    expect((await request.get(`/api/local/${a}`)).status()).toBe(404);
  for (const a of ["connect", "patch/apply", "run/start", "media"])
    expect((await request.post(`/api/local/${a}`, { data: {} })).status()).toBe(404);
  expect(Object.keys(await (await request.get("/api/capabilities")).json())).toEqual(["model"]);
});
test("generation refuses other sites, oversized and invalid input", async ({ request, baseURL }) => {
  const go = async (data: unknown, headers: Record<string, string>) =>
      (await request.post("/api/generate", { data, headers })).status(),
    own = { origin: baseURL! };
  expect(await go(body, {})).toBe(403);
  expect(await go(body, { origin: "https://evil.example" })).toBe(403);
  expect(await go(body, { ...own, "sec-fetch-site": "cross-site" })).toBe(403);
  expect(await go(body, own)).toBe(400);
  expect(await go({ pad: "z".repeat(90_000) }, own)).toBe(413);
});
test("the page can only talk to this site and OBS on this computer", async ({ page, request }) => {
  const h = (await request.get("/")).headers(),
    csp = h["content-security-policy"]!;
  expect(csp).toContain("connect-src 'self' blob: ws://127.0.0.1:* ws://localhost:*;");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("unsafe-eval");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-powered-by"]).toBeUndefined();
  const out: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://127.0.0.1:4321") && !/^(data|blob):/.test(r.url())) out.push(r.url());
  });
  await page.goto("/");
  await page.waitForTimeout(1000);
  expect(out).toEqual([]);
  expect(
    await page.evaluate(
      () =>
        new Promise((res) => {
          try {
            const w = new WebSocket("ws://192.0.2.1:4455");
            w.onopen = () => res("open");
            w.onerror = () => res("blocked");
          } catch {
            res("blocked");
          }
        }),
    ),
  ).toBe("blocked");
});
