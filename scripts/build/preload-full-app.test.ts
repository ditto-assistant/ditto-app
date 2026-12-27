import { afterEach, describe, expect, it } from "vitest"
import type { BundleItem } from "./app-shell-chunks"
import { fullAppFiles, insertPreload, preloadScript } from "./preload-full-app"

const chunk = (
  name: string,
  extra: Partial<Extract<BundleItem, { type: "chunk" }>> = {}
): BundleItem => ({
  type: "chunk",
  fileName: `assets/${name}.js`,
  isEntry: false,
  imports: [],
  facadeModuleId: null,
  ...extra,
})

const html = `<head><script>
  // A failed <script type="module"> fires no error
</script>
<script type="module" crossorigin src="/assets/main.js"></script>
<link rel="modulepreload" crossorigin href="/assets/boot.js">
</head>`

function added(path: string, files: string[]) {
  history.replaceState(null, "", path)
  document.head.replaceChildren()
  new Function(preloadScript(files))()
  return [...document.head.querySelectorAll("link")].map((link) => [
    link.getAttribute("rel"),
    link.getAttribute("href"),
  ])
}

afterEach(() => history.replaceState(null, "", "/"))

describe("preloading the full app", () => {
  it("lists what index.html does not already load", () => {
    const bundle = {
      main: chunk("main", { isEntry: true, imports: ["assets/boot.js"] }),
      boot: chunk("boot"),
      shell: chunk("app-shell", {
        moduleIds: ["/repo/src/FullApp.tsx"],
        imports: ["assets/boot.js", "assets/app-shared.js"],
        viteMetadata: { importedCss: ["assets/app-shell.css"] },
      }),
      shared: chunk("app-shared"),
      settings: chunk("Settings"),
    }
    expect(fullAppFiles(bundle, html).toSorted()).toEqual([
      "assets/app-shared.js",
      "assets/app-shell.css",
      "assets/app-shell.js",
    ])
  })

  it("goes before the bundle's own tags, not into a comment", () => {
    const page = insertPreload(html, ["assets/app-shell.js"])
    const at = page.indexOf("assets/app-shell.js")
    expect(at).toBeGreaterThan(page.indexOf("fires no error"))
    expect(at).toBeLessThan(page.indexOf('src="/assets/main.js"'))
    expect(() => insertPreload("<head></head>", [])).toThrow("no module script")
  })

  it.each(["/", "/chat", "/login", "/connections", "/oauth/consent"])(
    "starts the app's files on %s",
    (path) => {
      expect(added(path, ["assets/a.js", "assets/a.css"])).toEqual([
        ["modulepreload", "/assets/a.js"],
        ["preload", "/assets/a.css"],
      ])
    }
  )

  it.each([
    "/mcp",
    "/mcp/newkey",
    "/connect/claude",
    "/oauth/desktop-sign-in",
    "/oauth/bittensor",
  ])("leaves the onboarding shell alone on %s", (path) => {
    expect(added(path, ["assets/a.js"])).toEqual([])
  })
})
