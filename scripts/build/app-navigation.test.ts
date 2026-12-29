import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, it } from "vitest"

it("keeps serialized route functions valid when joined onto one line", () => {
  const moduleURL = pathToFileURL(resolve("scripts/build/app-navigation.ts"))
  // Node hands Workbox the source as written, as Vite's native config loader
  // does. Vitest would compile it first and add the missing semicolons.
  const script = `
    const { lazyAssetRoute, navigationRoute, staticImageRoute } = await import(${JSON.stringify(moduleURL.href)});
    const checked = [];
    const functions = {
      navigation: navigationRoute.urlPattern,
      lazyAsset: lazyAssetRoute.urlPattern,
      staticImage: staticImageRoute.urlPattern,
      ...lazyAssetRoute.options.plugins[0],
    };
    for (const [name, fn] of Object.entries(functions)) {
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
    "navigation",
    "lazyAsset",
    "staticImage",
    "cachedResponseWillBeUsed",
    "cacheWillUpdate",
    "handlerDidError",
  ])
})
