import { JSX } from "solid-js"

// SolidJS ref type (replaces React's Ref)
type Ref<T> = { current: T }

// Scroll behavior type - consolidated from multiple boolean flags
export type ScrollBehavior = "smooth" | "auto"

type ScrollState = "idle" | "userScrolling" | "streaming"

// Refs for scroll detection and control
interface ScrollRefs {
  scrollContainer: Ref<HTMLDivElement | null>
  userScrollingImage: Ref<boolean>
  userScrollingKeyboard: Ref<boolean>
  userScrollingManual: Ref<boolean>
  streamingTimeout: Ref<NodeJS.Timeout | null>
  isInitialScroll: Ref<boolean>
  prevScrollTop: Ref<number>
  scrollHeight: Ref<number>
  previousMessageCount: Ref<number>
  previousSyncCount: Ref<number>
}

// Force scroll function type
export type ForceScrollFunction = () => void

// Capture scroll position function type - for pagination scroll preservation
export type CaptureScrollPositionFunction = () => void

// Scroll detection function type
export type ScrollDetectionFunction = () => void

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
}

// Message menu actions interface
interface MessageMenuProps {
  id: string
  onCopy: () => void
  onDelete: () => void
  onShowMemories: () => void
}

// Hook return types for better type safety
interface ConversationHookResult {
  messages: any[] // Using any for now as the full Message type is complex
  isLoading: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean | undefined
  fetchNextPage: () => Promise<any>
  refetch: () => void
}

// Reduced motion preference detection
interface MotionPreferences {
  prefersReducedMotion: boolean
}
