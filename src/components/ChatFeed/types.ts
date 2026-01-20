import { JSX } from "solid-js"

// SolidJS ref type (replaces React's Ref)
type Ref<T> = { current: T }

// Scroll behavior type - consolidated from multiple boolean flags
export type ScrollBehavior = "smooth" | "auto"

// CustomScrollToBottom component props - simplified for ChatGPT-style scrolling
export interface CustomScrollToBottomProps {
  children: JSX.Element
  onScroll?: (e: Event) => void
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  // Optional: expose internal scroll container ref to parent
  scrollContainerRefExternal?: Ref<HTMLDivElement | null>
  // Messages array to detect optimistic state (for UI state)
  hasOptimisticMessages?: boolean
}
