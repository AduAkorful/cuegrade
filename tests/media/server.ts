import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { buildSync } from "esbuild";
/** Serves the test page and the named recordings on a free local port. */
export async function serve(dirs: string[], port = 0) {
  const js = buildSync({
    entryPoints: ["tests/media/page.ts"],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    tsconfig: "tsconfig.json",
  }).outputFiles[0]!.text;
  const s = createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url!, "http://x").pathname);
    if (u.startsWith("/file/")) {
      const f = dirs.map((d) => join(d, basename(u))).find(existsSync);
      if (!f) return void r.writeHead(404).end();
      r.writeHead(200, { "Content-Length": statSync(f).size });
      return void createReadStream(f).pipe(r);
    }
    r.writeHead(200, { "Content-Type": u === "/page.js" ? "text/javascript" : "text/html" }).end(
      u === "/page.js" ? js : "<!doctype html><title>t</title><script src=/page.js></script>",
    );
  });
  await new Promise<void>((r) => s.listen(port, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => s.close() };
}
