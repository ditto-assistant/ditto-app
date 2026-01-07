import { JSX } from "solid-js"

// SolidJS ref type (replaces React's Ref)
type Ref<T> = { current: T }

// Scroll behavior type - consolidated from multiple boolean flags
export type ScrollBehavior = "smooth" | "auto"

export type ScrollState = "idle" | "userScrolling" | "streaming"

// Refs for scroll detection and control
export interface ScrollRefs {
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

// Scroll detection function type
export type ScrollDetectionFunction = () => void

// CustomScrollToBottom component props
export interface CustomScrollToBottomProps {
  children: JSX.Element
  onScroll?: (e: Event) => void
  onScrollComplete?: () => void
  className?: string
  style?: JSX.CSSProperties
  scrollViewClassName?: string
  initialScrollBehavior?: ScrollBehavior
  detectScrollToTop?: ScrollDetectionFunction
  onScrollToTopRef?: Ref<ScrollDetectionFunction | null>
  forceScrollToBottomRef?: Ref<ForceScrollFunction | null>
  // Optional: expose internal scroll container ref to parent for distance computations
  scrollContainerRefExternal?: Ref<HTMLDivElement | null>
  // Messages array to detect optimistic state
  hasOptimisticMessages?: boolean
  // Callback to expose manual scroll state to parent
  onManualScrollStateChange?: (isManualScrolling: boolean) => void
}

// Message menu actions interface
export interface MessageMenuProps {
  id: string
  onCopy: () => void
  onDelete: () => void
  onShowMemories: () => void
}

// Hook return types for better type safety
export interface ConversationHookResult {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any[] // Using any for now as the full Message type is complex
  isLoading: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean | undefined
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fetchNextPage: () => Promise<any>
  refetch: () => void
}

// Reduced motion preference detection
export interface MotionPreferences {
  prefersReducedMotion: boolean
}
