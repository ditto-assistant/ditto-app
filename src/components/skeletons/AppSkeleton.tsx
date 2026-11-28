import { Component, For, Show } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { isMobileHomePath } from "@/lib/viewRoutes"
import ConversationSkeleton from "./ConversationSkeleton"

/**
 * App skeleton shown during initial load.
 * Smart skeleton that adapts to screen size:
 * - Widescreen (>=1280px): Shows TopBar, ChatFeed, SendMessage + Sidebar
 * - Mobile home paths (<1024px at /, /chat, /chats): Shows Agents home layout
 * - Mobile/Tablet deep links: Shows TopBar, ChatFeed, SendMessage
 */
const AppSkeleton: Component = () => {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const isMobileHome = () =>
    !isDesktop() &&
    typeof window !== "undefined" &&
    isMobileHomePath(window.location.pathname)

  return (
    <Show
      when={isWidescreen()}
      fallback={
        <Show when={isMobileHome()} fallback={<MobileSkeleton />}>
          <MobileAgentsHomeSkeleton />
        </Show>
      }
    >
      <WidescreenSkeleton />
    </Show>
  )
}

/** Mobile phone home skeleton - matches the Agents home screen layout */
const MobileAgentsHomeSkeleton: Component = () => {
  return (
    <div
      class="app fixed inset-0 flex flex-col bg-background"
      data-testid="mobile-home-skeleton"
      aria-hidden="true"
    >
      <header class="flex min-h-14 shrink-0 items-center justify-between gap-2 px-4 pt-2">
        <div class="h-9 w-36 rounded-full bg-muted/60 animate-pulse" />
        <div class="flex items-center gap-2">
          <div class="h-9 w-9 rounded-full bg-muted/50 animate-pulse" />
          <div class="h-9 w-9 rounded-full bg-muted/60 animate-pulse" />
        </div>
      </header>
      <div class="flex flex-1 flex-col gap-4 overflow-hidden px-4 pt-3">
        <div class="flex h-20 items-center gap-3.5 rounded-[20px] border border-border/50 bg-muted/20 px-3.5">
          <div class="h-12 w-12 shrink-0 rounded-full bg-muted/60 animate-pulse" />
          <div class="flex flex-1 flex-col gap-2">
            <div class="h-4 w-24 rounded bg-muted/60 animate-pulse" />
            <div class="h-3 w-44 rounded bg-muted/40 animate-pulse" />
          </div>
        </div>
        <div class="flex flex-col gap-3 pt-2">
          <For each={[0, 1, 2, 3]}>
            {() => (
              <div class="flex items-center gap-3.5 px-1 py-1.5">
                <div class="h-12 w-12 shrink-0 rounded-full bg-muted/50 animate-pulse" />
                <div class="flex flex-1 flex-col gap-2">
                  <div class="h-4 w-32 rounded bg-muted/50 animate-pulse" />
                  <div class="h-3 w-48 rounded bg-muted/35 animate-pulse" />
                </div>
              </div>
            )}
          </For>
        </div>
      </div>
      <footer class="shrink-0 px-4 pb-4 pt-2">
        <div class="h-12 w-full rounded-full border border-border/50 bg-muted/30 animate-pulse" />
      </footer>
    </div>
  )
}

/** Mobile/Tablet skeleton - vertical stack layout */
const MobileSkeleton: Component = () => {
  return (
    <div class="app fixed inset-0 flex flex-col bg-background">
      <TopBarSkeleton />
      <ChatFeedSkeleton />
      <SendMessageSkeleton />
    </div>
  )
}

/** Widescreen skeleton - main content only (sidebar handles its own loading inline) */
const WidescreenSkeleton: Component = () => {
  return (
    <div class="fixed inset-0 flex h-svh overflow-hidden bg-background">
      {/* Main content area - sidebar renders immediately with inline loading states */}
      <div class="flex-1 min-w-0 flex flex-col">
        <TopBarSkeleton />
        <ChatFeedSkeleton />
        <SendMessageSkeleton />
      </div>
    </div>
  )
}

/** TopBar skeleton - header with logo and buttons */
const TopBarSkeleton: Component = () => {
  return (
    <header class="flex-shrink-0 w-full backdrop-blur-md border-b border-border/50 px-4 py-4">
      <nav class="flex items-center justify-between w-full">
        {/* Left button skeleton */}
        <div class="h-10 w-10 rounded-full bg-muted/60 animate-pulse" />

        {/* Center logo skeleton */}
        <div class="flex-1 flex items-center justify-center px-4">
          <div class="h-10 w-32 rounded bg-muted/60 animate-pulse" />
        </div>

        {/* Right buttons skeleton */}
        <div class="flex items-center gap-2">
          <div class="h-10 w-10 rounded-full bg-muted/60 animate-pulse" />
          <div class="h-10 w-10 rounded-full bg-muted/60 animate-pulse" />
        </div>
      </nav>
    </header>
  )
}

/** ChatFeed skeleton - message bubbles */
const ChatFeedSkeleton: Component = () => (
  <main class="flex-1 min-h-0 overflow-hidden">
    <ConversationSkeleton />
  </main>
)

/** SendMessage skeleton - input area */
const SendMessageSkeleton: Component = () => {
  return (
    <footer class="flex-shrink-0 p-4">
      <div class="max-w-3xl mx-auto">
        <div class="flex items-center gap-2 p-3 rounded-2xl border border-border/50 bg-muted/20">
          <div class="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
          <div class="flex-1 h-10 rounded-xl bg-muted/40 animate-pulse" />
          <div class="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
        </div>
      </div>
    </footer>
  )
}

export default AppSkeleton
