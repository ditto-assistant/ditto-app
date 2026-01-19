import { JSX } from "solid-js"

// SolidJS ref type (replaces React's Ref)
type Ref<T> = { current: T }

// Scroll behavior type - consolidated from multiple boolean flags
export type ScrollBehavior = "smooth" | "auto"

// Force scroll function type
export type ForceScrollFunction = () => void

// Scroll to user message function type - for ChatGPT-style anchoring
export type ScrollToUserMessageFunction = (targetElement: HTMLElement) => void

// Capture scroll position function type - for pagination scroll preservation
export type CaptureScrollPositionFunction = () => void

// CustomScrollToBottom component props
export interface CustomScrollToBottomProps {
  children: JSX.Element
  onScroll?: (e: Event) => void
  onScrollComplete?: () => void
  class?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  initialScrollBehavior?: ScrollBehavior
  forceScrollToBottomRef?: Ref<ForceScrollFunction | null>
  // Ref to a function that captures scroll position immediately (for pagination)
  captureScrollPositionRef?: Ref<CaptureScrollPositionFunction | null>
  // Optional: expose internal scroll container ref to parent for distance computations
  scrollContainerRefExternal?: Ref<HTMLDivElement | null>
  // Messages array to detect optimistic state
  hasOptimisticMessages?: boolean
  // Flag to prevent scroll-to-bottom during pagination (includes blocking buffer time)
  isFetchingNextPage?: boolean
  // Raw fetch status - fires immediately when fetch completes, before the blocking buffer expires
  // Pass as a direct value (not wrapped in function) - SolidJS will create a reactive getter
  rawIsFetchingNextPage?: boolean
  // Callback to expose manual scroll state to parent
  onManualScrollStateChange?: (isManualScrolling: boolean) => void
  // Flag indicating pagination restoration is in progress (blocks auto-scroll)
  isPaginatingNow?: boolean
  // Ref to scroll to user message function - for ChatGPT-style anchoring
  scrollToUserMessageRef?: Ref<ScrollToUserMessageFunction | null>
}
