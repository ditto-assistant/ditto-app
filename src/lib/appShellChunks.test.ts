import { describe, expect, it } from "vitest"
import {
  appShellFiles,
  type BundleChunk,
  chunksContaining,
  POLKADOT_MODULE,
} from "../../scripts/build/app-shell-chunks"

const chunk = (
  fileName: string,
  options: Partial<BundleChunk> = {}
): BundleChunk => ({
  type: "chunk",
  fileName,
  isEntry: false,
  imports: [],
  facadeModuleId: null,
  ...options,
})

describe("appShellFiles", () => {
  // main -(import())-> FullApp -(import())-> Settings -(import())-> polkadot.
  // `shared` is used by the shell and by Settings; `forms` by Settings only.
  const bundle = {
    "assets/main.js": chunk("assets/main.js", {
      isEntry: true,
      imports: ["assets/runtime.js"],
      viteMetadata: { importedCss: new Set(["assets/main.css"]) },
    }),
    "assets/runtime.js": chunk("assets/runtime.js"),
    "assets/FullApp.js": chunk("assets/FullApp.js", {
      imports: ["assets/shared.js", "assets/runtime.js"],
      facadeModuleId: "/app/src/FullApp.tsx",
    }),
    "assets/shared.js": chunk("assets/shared.js", {
      // A cycle back into the shell must not loop the walk.
      imports: ["assets/FullApp.js"],
      viteMetadata: { importedCss: new Set(["assets/shared.css"]) },
    }),
    "assets/Settings.js": chunk("assets/Settings.js", {
      imports: ["assets/shared.js", "assets/forms.js"],
      facadeModuleId: "/app/src/components/modals/Settings/Settings.tsx",
      viteMetadata: { importedCss: new Set(["assets/Settings.css"]) },
    }),
    "assets/forms.js": chunk("assets/forms.js"),
    "assets/polkadot.js": chunk("assets/polkadot.js", {
      moduleIds: ["/app/node_modules/@polkadot/util/index.js"],
    }),
    "assets/icon.svg": { type: "asset" as const, fileName: "assets/icon.svg" },
  }
  const shellModules = [/[\\/]src[\\/]FullApp\.tsx$/]

  it("holds what the first screen needs, stylesheets included, and nothing lazy", () => {
    expect([...appShellFiles(bundle, shellModules)].sort()).toEqual([
      "assets/FullApp.js",
      "assets/main.css",
      "assets/main.js",
      "assets/runtime.js",
      "assets/shared.css",
      "assets/shared.js",
    ])
  })

  it("finds a shell module the bundler merged into a chunk with no facade", () => {
    const merged = {
      ...bundle,
      "assets/FullApp.js": chunk("assets/FullApp.js", {
        moduleIds: ["/app/src/FullApp.tsx", "/app/src/other.ts"],
      }),
    }
    expect(appShellFiles(merged, shellModules)).toContain("assets/FullApp.js")
  })

  it("fails the build instead of dropping a renamed shell module", () => {
    expect(() => appShellFiles(bundle, [/src\/Renamed\.tsx$/])).toThrow(
      "no chunk holds the app shell module"
    )
  })

  it("finds a Polkadot module that a static import pulled into the shell", () => {
    const shell = appShellFiles(bundle, shellModules)
    expect(chunksContaining(bundle, POLKADOT_MODULE, shell)).toEqual([])
    const leaked = {
      ...bundle,
      "assets/runtime.js": chunk("assets/runtime.js", {
        moduleIds: ["/app/node_modules/@polkadot/util/index.js"],
      }),
    }
    expect(
      chunksContaining(
        leaked,
        POLKADOT_MODULE,
        appShellFiles(leaked, shellModules)
      )
    ).toEqual(["assets/runtime.js"])
  })
})
