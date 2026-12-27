import { CodeSurface, MemoriesSurface, TemporaryChatSurface } from "./lazyTools"
import { isDesktopApp } from "@/lib/platform"
import type { PrimaryDestination } from "@/lib/shell"

export type Tool = PrimaryDestination | "memories" | "archived" | "todos"

// The first Code item and individually targeted routes can prepare their
// modules without mounting their views or starting any account queries.
const quickTools = {
  code: CodeSurface,
  temporary: TemporaryChatSurface,
  memories: MemoriesSurface,
}
const loaders: Partial<Record<Tool, () => Promise<unknown>>> = {
  files: () => import("@/components/files/FilesSurface"),
  studio: () => import("@/components/shell/StudioEntrySurface"),
  friends: () => import("@/components/shell/FriendsSurface"),
  todos: () => import("@/components/shell/TodosSurface"),
  archived: () => import("@/components/modals/Settings/ArchivedTabContent"),
}

export function prepareTool(tool: Tool) {
  if (tool === "code" || tool === "temporary" || tool === "memories") {
    if (!isDesktopApp()) {
      const connection = (
        navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string }
        }
      ).connection
      if (connection?.saveData || connection?.effectiveType?.includes("2g"))
        return
    }
    // Solid 2 clears the in-flight promise on rejection. Catch the
    // speculative failure here and let the next render retry the loader.
    void quickTools[tool].preload().catch(() => {})
  } else if (isDesktopApp()) {
    void loaders[tool]?.().catch(() => {})
  }
}
