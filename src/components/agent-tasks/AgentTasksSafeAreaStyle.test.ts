import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/ChatFeed.css"), "utf8")
const v2Styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const surfaceSource = readFileSync(
  resolve("src/components/agent-tasks/AgentTasksSurface.tsx"),
  "utf8"
)
const skeletonSource = readFileSync(
  resolve("src/components/skeletons/SurfaceSkeletons.tsx"),
  "utf8"
)

describe("V2 native safe-area contract", () => {
  it("keeps the loaded and loading Tasks headers below the iOS status area", () => {
    expect(surfaceSource).toContain('data-main-surface="agent-tasks"')
    expect(skeletonSource).toMatch(
      /AgentTasksSkeleton[\s\S]*?data-main-surface="agent-tasks"/
    )
    expect(styles).toMatch(
      /body\.platform-ios\.platform-native[\s\S]*?\.main-surface-shell\[data-main-surface="agent-tasks"\][\s\S]*?> \.main-surface-header\s*\{[\s\S]*?min-height:\s*calc\(56px \+ env\(safe-area-inset-top, 0px\)\);[\s\S]*?padding-top:\s*calc\(10px \+ env\(safe-area-inset-top, 0px\)\);/
    )
  })

  it("keeps the Search heading below the iOS status area", () => {
    expect(v2Styles).toMatch(
      /body\.platform-ios\.platform-native \.v2-search-surface > \.v2-depth-scroll\s*\{[\s\S]*?padding-top:\s*calc\(12px \+ env\(safe-area-inset-top, 0px\)\);/
    )
  })
})
