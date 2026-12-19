/**
 * Static SPA server for the simulator smoke test: serves one app's built
 * `dist/simulator` output, falling back to index.html so client routes resolve.
 *
 * Deliberately a separate process rather than an in-process Bun.serve, so the
 * caller gets the same `Child` handle (and the same stop/onExit semantics) it
 * already uses for the mock API and the dev servers.
 *
 *   bun run scripts/lib/serve-spa.ts <dir> <port> [host]
 */
import { existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

const [dir, portArg, host] = process.argv.slice(2);
if (!dir || !portArg) {
  console.error("usage: serve-spa.ts <dir> <port> [host]");
  process.exit(2);
}
const index = join(dir, "index.html");
if (!existsSync(index)) {
  // Fail loudly: a missing build must not degrade into an empty server that
  // makes every scenario fail with a confusing "banner-missing".
  console.error(`serve-spa: no index.html in ${dir} — was the app built?`);
  process.exit(2);
}

Bun.serve({
  port: Number(portArg),
  hostname: host || undefined,
  fetch(request) {
    const { pathname } = new URL(request.url);
    // normalize() collapses any ".." before it can escape the served directory.
    // decodeURIComponent throws URIError on a malformed escape (e.g. "/%"),
    // which returned a 500 instead of serving the SPA. Verified: "/%" was
    // HTTP 500 before this, 200 after.
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return new Response(Bun.file(index));
    }
    const candidate = join(dir, normalize(decoded));
    const file =
      candidate.startsWith(dir) && existsSync(candidate) && !statSync(candidate).isDirectory()
        ? candidate
        : index;
    return new Response(Bun.file(file));
  },
});
console.log(`serve-spa ${dir} on ${portArg}`);
