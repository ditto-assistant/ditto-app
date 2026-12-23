import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, it } from "vitest"
it("serves catalog JSON relative to the config when the caller cwd differs", () => {
  const configURL = pathToFileURL(resolve("vite.config.catalog.ts")).href
  // Execute the real server config in its native runtime. Vitest intentionally
  // rewrites import.meta.url to HTTP URLs in this suite's jsdom environment.
  const script = `
    const { default: factory } = await import(${JSON.stringify(configURL)});
    const config = await factory({ command: "serve", mode: "test" });
    const plugin = config.plugins.flat(3).find(p => p.name === "ditto-catalog-files");
    let middleware;
    plugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
    let contentType, body, nextCalls = 0;
    const response = { setHeader(_name, value) { contentType = value; }, end(value) { body = value.toString(); } };
    const next = () => nextCalls++;
    middleware({ url: "/catalog-data/screens.json?v=2" }, response, next);
    const validNextCalls = nextCalls;
    middleware({ url: "/catalog-data/../private.json" }, response, next);
    console.log(JSON.stringify({ contentType, entries: JSON.parse(body).length, validNextCalls, nextCalls }));
  `
  const stdout = execFileSync("bun", ["-e", script], {
    cwd: tmpdir(),
    env: { ...process.env, VITE_PULSE_ENABLED: "false" },
    encoding: "utf8",
  })
  const result = JSON.parse(stdout.trim())
  expect(result.contentType).toBe("application/json")
  expect(result.entries).toBeGreaterThan(0)
  expect(result.validNextCalls).toBe(0)
  expect(result.nextCalls).toBe(1)
})
