import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const fullAppSource = readFileSync(resolve("src/FullApp.tsx"), "utf8")

describe("FullApp artifact modal loading", () => {
  it("keeps the artifact editor out of the initial authenticated bundle", () => {
    expect(fullAppSource).not.toContain(
      'import ArtifactsModal from "@/components/ArtifactsModal"'
    )
    expect(fullAppSource).toContain(
      'load={() => import("@/components/ArtifactsModal")}'
    )
  })

  it("contains the lazy load inside a modal-level Suspense fallback", () => {
    expect(fullAppSource).toContain("<LazyShow")
    expect(fullAppSource).toContain("fallback={<ArtifactsSkeletonModal />}")
    expect(fullAppSource).toContain("{(ArtifactsModal) => <ArtifactsModal />}")
  })
})
