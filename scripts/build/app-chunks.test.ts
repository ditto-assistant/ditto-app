import { describe, expect, it } from "vitest"
import { sharedAppChunk } from "./app-chunks"

const graph: Record<string, { static?: string[]; dynamic?: string[] }> = {
  "/src/FullApp.tsx": {
    static: ["/src/home.ts", "/src/modal.ts"],
    dynamic: ["/src/settings.ts"],
  },
  "/src/OnboardingApp.tsx": {
    static: ["/src/layout.ts"],
    dynamic: ["/src/mcp.ts"],
  },
  "/src/mcp.ts": { static: ["/src/modal.ts"] },
  "/src/modal.ts": { static: ["/src/focus.ts"] },
  // A cycle must not hang the walk.
  "/src/focus.ts": { static: ["/src/modal.ts"] },
  "/src/settings.ts": { static: ["/src/layout.ts"] },
}
const context = {
  getModuleInfo: (id: string) =>
    graph[id]
      ? {
          importedIds: graph[id].static ?? [],
          dynamicallyImportedIds: graph[id].dynamic ?? [],
        }
      : null,
}

describe("sharedAppChunk", () => {
  it("names only what FullApp and an onboarding page both load", () => {
    const name = sharedAppChunk("/src")
    const shared = [...Object.keys(graph), "/src/home.ts", "/src/layout.ts"]
      .filter((id) => name(id, context))
      .toSorted()
    expect(shared).toEqual(["/src/focus.ts", "/src/modal.ts"])
  })

  it("fails when the onboarding shell has moved", () => {
    expect(() => sharedAppChunk("/other")("/src/home.ts", context)).toThrow(
      "OnboardingApp.tsx is not in the bundle"
    )
  })
})
