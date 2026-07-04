import { Component, Show } from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import ConversationSkeleton from "./ConversationSkeleton"

/**
 * App skeleton shown during initial load. It mirrors the V2 shell so auth and
 * query boot never flash the older top-bar-first layout.
 */
const AppSkeleton: Component = () => {
  const isWidescreen = useMediaQuery("(min-width: 1024px)")

  return (
    <Show when={isWidescreen()} fallback={<MobileSkeleton />}>
      <WidescreenSkeleton />
    </Show>
  )
}

const MobileSkeleton: Component = () => {
  return (
    <div class="app fixed inset-0 flex flex-col bg-background">
      <MobileHeaderSkeleton />
      <ChatFeedSkeleton />
      <SendMessageSkeleton />
    </div>
  )
}

const WidescreenSkeleton: Component = () => {
  return (
    <div
      class="fixed inset-0 flex h-svh overflow-hidden bg-background text-foreground"
      style={{ background: "var(--app-background, var(--background))" }}
    >
      <aside class="glass-chrome flex w-[304px] shrink-0 flex-col border-r">
        <div class="flex h-[52px] items-center gap-3 border-b border-border/45 px-3">
          <div class="h-9 w-9 rounded-lg bg-muted/60 animate-pulse" />
          <div class="min-w-0 flex-1 space-y-2">
            <div class="h-3 w-24 rounded bg-muted/60 animate-pulse" />
            <div class="h-2 w-16 rounded bg-muted/45 animate-pulse" />
          </div>
        </div>
        <div class="grid grid-cols-3 gap-2 border-b border-border/45 p-2">
          <div class="h-10 rounded-lg bg-muted/50 animate-pulse" />
          <div class="h-10 rounded-lg bg-muted/35 animate-pulse" />
          <div class="h-10 rounded-lg bg-muted/35 animate-pulse" />
        </div>
        <div class="border-b border-border/45 p-2">
          <div class="h-9 rounded-lg bg-muted/35 animate-pulse" />
        </div>
        <div class="flex-1 space-y-3 p-4">
          <div class="h-3 w-28 rounded bg-muted/45 animate-pulse" />
          <div class="h-11 rounded-lg bg-muted/35 animate-pulse" />
          <div class="h-11 rounded-lg bg-muted/30 animate-pulse" />
          <div class="h-11 rounded-lg bg-muted/25 animate-pulse" />
        </div>
      </aside>

      <main class="flex min-w-0 flex-1 flex-col">
        <ChatFeedSkeleton />
        <SendMessageSkeleton />
      </main>

      <aside class="hidden w-[34vw] max-w-[560px] min-w-[360px] border-l border-border/45 p-4 xl:flex">
        <div class="glass-panel flex min-h-0 w-full flex-col rounded-lg border">
          <div class="flex h-14 items-center gap-3 border-b border-border/45 px-4">
            <div class="h-8 w-8 rounded-lg bg-muted/50 animate-pulse" />
            <div class="h-4 w-24 rounded bg-muted/50 animate-pulse" />
          </div>
          <div class="space-y-3 p-4">
            <div class="h-24 rounded-lg bg-muted/35 animate-pulse" />
            <div class="h-20 rounded-lg bg-muted/30 animate-pulse" />
            <div class="h-20 rounded-lg bg-muted/25 animate-pulse" />
          </div>
        </div>
      </aside>
    </div>
  )
}

const MobileHeaderSkeleton: Component = () => {
  return (
    <header class="glass-chrome flex-shrink-0 w-full border-b px-4 py-3">
      <nav class="flex items-center justify-between w-full">
        <div class="h-10 w-10 rounded-lg bg-muted/60 animate-pulse" />

        <div class="flex-1 flex items-center justify-center px-4">
          <div class="h-10 w-32 rounded bg-muted/60 animate-pulse" />
        </div>

        <div class="flex items-center gap-2">
          <div class="h-10 w-10 rounded-lg bg-muted/60 animate-pulse" />
          <div class="h-10 w-10 rounded-lg bg-muted/60 animate-pulse" />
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
        <div class="glass-panel flex items-center gap-2 rounded-lg border p-3">
          <div class="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
          <div class="flex-1 h-10 rounded-xl bg-muted/40 animate-pulse" />
          <div class="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
        </div>
      </div>
    </footer>
  )
}

export default AppSkeleton
