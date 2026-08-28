import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { v2GroupArtifactsByFolder } from "./V2FileDirectoryList"

const file = (path: string, agentId = "main"): AgentArtifact =>
  ({ id: path, agentId, path, title: path }) as AgentArtifact

describe("v2GroupArtifactsByFolder", () => {
  it("keeps nested directories under their parent instead of at the root", () => {
    const { folders } = v2GroupArtifactsByFolder([
      file("ditto-app/a.md"),
      file("ditto-app/b.md"),
      file("ditto-app/cmd/worker/main.go"),
      file("ditto-app/cmd/worker/util.go"),
      file("ditto-app/cmd/share/main.go"),
      file("ditto-app/cmd/share/util.go"),
      file("apps/notes.md"),
      file("apps/plan.md"),
    ])

    expect(folders.map((folder) => folder.name)).toEqual(["apps", "ditto-app"])

    const dittoApp = folders[1]
    expect(dittoApp.files.map((item) => item.path)).toEqual([
      "ditto-app/a.md",
      "ditto-app/b.md",
    ])
    expect(dittoApp.folders.map((folder) => folder.name)).toEqual(["cmd"])
    expect(dittoApp.folders[0].folders.map((folder) => folder.path)).toEqual([
      "ditto-app/cmd/share",
      "ditto-app/cmd/worker",
    ])
  })

  it("counts every file at or below a folder", () => {
    const { folders } = v2GroupArtifactsByFolder([
      file("ditto-app/a.md"),
      file("ditto-app/cmd/worker/main.go"),
      file("ditto-app/cmd/share/main.go"),
    ])

    expect(folders[0].fileCount).toBe(3)
    expect(folders[0].folders[0].fileCount).toBe(2)
  })

  it("collapses a chain of single-child folders into one row", () => {
    const { folders } = v2GroupArtifactsByFolder([
      file("ditto-app/.agents/skills/impeccable/run.md"),
      file("ditto-app/.agents/skills/impeccable/notes.md"),
    ])

    expect(folders).toHaveLength(1)
    expect(folders[0].name).toBe("ditto-app/.agents/skills/impeccable")
    expect(folders[0].path).toBe("ditto-app/.agents/skills/impeccable")
    expect(folders[0].fileCount).toBe(2)
  })

  it("gathers the agents owning files anywhere below a folder", () => {
    const { folders } = v2GroupArtifactsByFolder([
      file("notes/today.md", "agent-1"),
      file("notes/archive/old.md", "agent-2"),
      file("notes/archive/older.md", "agent-1"),
    ])

    expect(folders[0].agentIds.sort()).toEqual(["agent-1", "agent-2"])
  })

  it("leaves root-level files loose", () => {
    const { folders, loose } = v2GroupArtifactsByFolder([
      file("brief.md"),
      file("/leading-slash.md"),
      file("notes/today.md"),
    ])

    expect(loose.map((item) => item.path)).toEqual([
      "brief.md",
      "/leading-slash.md",
    ])
    expect(folders.map((folder) => folder.name)).toEqual(["notes"])
  })
})

describe("folder expansion state", () => {
  // Opening a file swaps the directory list out for the previewer. When the
  // expansion set lived in the component, coming back collapsed every folder
  // the reader had opened — so the signal is module-scoped instead.
  it("is not re-created per component instance", () => {
    const source = readFileSync(
      resolve("src/components/v2/V2FileDirectoryList.tsx"),
      "utf8"
    )
    const declaration = source.indexOf(
      "const [expanded, setExpanded] = createSignal"
    )
    const component = source.indexOf(
      "export default function V2FileDirectoryList"
    )

    expect(declaration).toBeGreaterThan(-1)
    expect(declaration).toBeLessThan(component)
  })
})
