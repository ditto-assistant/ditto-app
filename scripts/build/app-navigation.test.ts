import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, it } from "vitest"

it("keeps the lazy route's plugin functions valid once Workbox joins their lines", () => {
  const moduleURL = pathToFileURL(resolve("scripts/build/app-navigation.ts"))
  // Node hands Workbox the source as written, as Vite's native config loader
  // does. Vitest would compile it first and add the missing semicolons.
  const script = `
    const { lazyAssetRoute } = await import(${JSON.stringify(moduleURL.href)});
    const checked = [];
    for (const [name, fn] of Object.entries(lazyAssetRoute.options.plugins[0])) {
      new Function("return (" + fn.toString().replace(/\\s*\\n\\s*/g, " ") + ")");
      checked.push(name);
    }
    console.log(JSON.stringify(checked));
  `
  const stdout = execFileSync(
    "node",
    ["--input-type=module", "--eval", script],
    { encoding: "utf8" }
  )
  expect(JSON.parse(stdout)).toEqual([
    "cachedResponseWillBeUsed",
    "cacheWillUpdate",
    "handlerDidError",
  ])
})
