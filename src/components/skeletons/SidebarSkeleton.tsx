import { Component } from "solid-js"

/**
 * Sidebar skeleton shown while sidebar content loads.
 * Matches the WidescreenLayout sidebar structure:
 * - Header with toggle buttons (Subjects/Graph/Chats)
 * - Memory network visualization placeholder
 */
const SidebarSkeleton: Component = () => {
  return (
    <div class="flex flex-col h-full">
      {/* Sidebar header with toggle buttons */}
      <div class="flex items-center gap-2 p-3 border-b border-border/50">
        <div class="flex gap-1">
          <div class="h-8 w-20 rounded-lg bg-muted/60 animate-pulse" />
          <div class="h-8 w-16 rounded-lg bg-muted/40 animate-pulse" />
          <div class="h-8 w-16 rounded-lg bg-muted/40 animate-pulse" />
        </div>
      </div>

      {/* Memory network visualization placeholder */}
      <div class="flex-1 p-4 flex items-center justify-center">
        <div class="relative w-64 h-64">
          {/* Central node */}
          <div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-16 w-16 rounded-full bg-muted/60 animate-pulse" />
          {/* Surrounding nodes */}
          <div class="absolute top-4 left-1/2 -translate-x-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
          <div class="absolute bottom-4 left-1/2 -translate-x-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
          <div class="absolute top-1/2 left-4 -translate-y-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
          <div class="absolute top-1/2 right-4 -translate-y-1/2 h-10 w-10 rounded-full bg-muted/40 animate-pulse" />
          {/* Diagonal nodes */}
          <div class="absolute top-8 left-8 h-8 w-8 rounded-full bg-muted/30 animate-pulse" />
          <div class="absolute top-8 right-8 h-8 w-8 rounded-full bg-muted/30 animate-pulse" />
          <div class="absolute bottom-8 left-8 h-8 w-8 rounded-full bg-muted/30 animate-pulse" />
          <div class="absolute bottom-8 right-8 h-8 w-8 rounded-full bg-muted/30 animate-pulse" />
        </div>
      </div>
    </div>
  )
}

export default SidebarSkeleton
