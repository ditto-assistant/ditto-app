import { describe, expect, it } from "vitest"
import {
  type BundleChunk,
  isPayWithTaoEntry,
  lazyOnlyChunks,
} from "../../scripts/build/lazy-only-chunks"

const chunk = (
  fileName: string,
  options: Partial<BundleChunk> = {}
): BundleChunk => ({
  type: "chunk",
  fileName,
  isEntry: false,
  imports: [],
  dynamicImports: [],
  facadeModuleId: null,
  ...options,
})

describe("lazyOnlyChunks (Pay with TAO precache exclusion)", () => {
  // main -> Settings -(import())-> polkadotChain -> util (shared by both
  // polkadot entries) and rxjs; Settings -(import())-> util-crypto -> util.
  // main also statically uses `shared`, which polkadotChain imports too.
  const bundle = {
    "assets/main.js": chunk("assets/main.js", {
      isEntry: true,
      imports: ["assets/shared.js"],
      dynamicImports: ["assets/Settings.js"],
    }),
    "assets/Settings.js": chunk("assets/Settings.js", {
      dynamicImports: ["assets/polkadotChain.js", "assets/util-crypto.js"],
      facadeModuleId: "/app/src/components/modals/Settings/Settings.tsx",
    }),
    "assets/polkadotChain.js": chunk("assets/polkadotChain.js", {
      imports: ["assets/util.js", "assets/rxjs.js", "assets/shared.js"],
      facadeModuleId: "/app/src/lib/chainGamma/polkadotChain.ts",
    }),
    // Rolldown merged the util-crypto entry into a facade-less shared chunk
    // (seen in the real build): only its module ids say what it is.
    "assets/util-crypto.js": chunk("assets/util-crypto.js", {
      imports: ["assets/util.js"],
      facadeModuleId: null,
      moduleIds: [
        "/app/node_modules/@polkadot/networks/packageInfo.js",
        "/app/node_modules/@polkadot/x-global/index.js",
      ],
    }),
    "assets/util.js": chunk("assets/util.js"),
    "assets/rxjs.js": chunk("assets/rxjs.js"),
    "assets/shared.js": chunk("assets/shared.js"),
    "assets/style.css": {
      type: "asset" as const,
      fileName: "assets/style.css",
    },
  }

  it("finds every chunk only the gated entries reach, shared names included", () => {
    expect([...lazyOnlyChunks(bundle, isPayWithTaoEntry)].sort()).toEqual([
      "assets/polkadotChain.js",
      "assets/rxjs.js",
      "assets/util-crypto.js",
      "assets/util.js",
    ])
  })

  it("keeps a chunk the rest of the app also reaches", () => {
    const gated = lazyOnlyChunks(bundle, isPayWithTaoEntry)
    expect(gated.has("assets/shared.js")).toBe(false)
    expect(gated.has("assets/Settings.js")).toBe(false)
    expect(gated.has("assets/main.js")).toBe(false)
  })

  it("gates nothing when no entry is gated", () => {
    expect(lazyOnlyChunks(bundle, () => false).size).toBe(0)
  })
})
