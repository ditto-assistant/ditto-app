import { lazy } from "solid-js"

// The launcher and the feed must share the same resolved lazy components.
export const TemporaryChatSurface = lazy(
  () => import("@/components/shell/TemporaryChatSurface")
)
export const MemoriesSurface = lazy(
  () => import("@/components/MemoriesSurface")
)
export const CodeSurface = lazy(() =>
  import("@/components/code/CodeSurface").then((module) => ({
    default: module.CodeSurface,
  }))
)
