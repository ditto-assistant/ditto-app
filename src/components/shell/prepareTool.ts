import { isDesktopApp } from "@/lib/platform"
import type { PrimaryDestination } from "@/lib/shell"

export type Tool = PrimaryDestination | "memories" | "archived"

// These are local, signed renderer chunks in Desktop. Do not speculatively
// transfer them on the web. Import only the selected route's code, without
// mounting the surface or starting its queries.
const loaders: Partial<Record<Tool, () => Promise<unknown>>> = {
  code: () => import("@/components/code/CodeSurface"),
  files: () => import("@/components/files/FilesSurface"),
  studio: () => import("@/components/shell/StudioEntrySurface"),
  friends: () => import("@/components/shell/FriendsSurface"),
  temporary: () => import("@/components/shell/TemporaryChatSurface"),
  memories: () => import("@/components/MemoriesSurface"),
  archived: () => import("@/components/modals/Settings/ArchivedTabContent"),
}

export function prepareTool(tool: Tool) {
  if (!isDesktopApp()) return
  // Dynamic import shares in-flight work. Keep a failed speculative load
  // separate from the lazy component's own retry and error boundary.
  void loaders[tool]?.().catch(() => {})
}
