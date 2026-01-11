import { Component, Show } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"

/**
 * App skeleton shown during initial load.
 * Smart skeleton that adapts to screen size:
 * - Widescreen (>=1280px): Shows TopBar, ChatFeed, SendMessage + Sidebar
 * - Mobile/Tablet: Shows TopBar, ChatFeed, SendMessage
 */
const AppSkeleton: Component = () => {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  return (
    <Show when={isWidescreen()} fallback={<MobileSkeleton />}>
      <WidescreenSkeleton />
    </Show>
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

/** Widescreen skeleton - main content + sidebar */
const WidescreenSkeleton: Component = () => {
  return (
    <div class="fixed inset-0 flex h-svh overflow-hidden bg-background">
      {/* Main content area */}
      <div class="flex-1 min-w-0 flex flex-col">
        <TopBarSkeleton />
        <ChatFeedSkeleton />
        <SendMessageSkeleton />
      </div>

      {/* Sidebar skeleton */}
      <aside class="w-[600px] border-l border-border/50 flex flex-col">
        {/* Sidebar header */}
        <div class="flex items-center gap-2 p-3 border-b border-border/50">
          <div class="flex gap-1">
            <div class="h-8 w-24 rounded-lg bg-muted/60 animate-pulse" />
            <div class="h-8 w-24 rounded-lg bg-muted/40 animate-pulse" />
          </div>
        </div>

        {/* Sidebar content - memory network placeholder */}
        <div class="flex-1 p-4 flex items-center justify-center">
          <div class="relative w-64 h-64">
            {/* Central node */}
            <div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-16 w-16 rounded-full bg-muted/60 animate-pulse" />
            {/* Surrounding nodes */}
            <div class="absolute top-4 left-1/2 -translate-x-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
            <div class="absolute bottom-4 left-1/2 -translate-x-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
            <div class="absolute top-1/2 left-4 -translate-y-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
            <div class="absolute top-1/2 right-4 -translate-y-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
          </div>
        </div>
      </aside>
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
const ChatFeedSkeleton: Component = () => {
  return (
    <main class="flex-1 min-h-0 overflow-hidden p-4">
      <div class="flex flex-col gap-4 max-w-3xl mx-auto">
        {/* Skeleton message bubbles */}
        <div class="flex justify-end">
          <div class="h-12 w-48 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-start">
          <div class="h-24 w-64 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-end">
          <div class="h-10 w-36 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-start">
          <div class="h-16 w-56 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>
    </main>
  )
}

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
