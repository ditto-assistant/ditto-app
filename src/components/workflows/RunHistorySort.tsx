import { Component } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { RunSortOrder } from "@/components/recipes/runPresentation"
import { fieldControl, helperText } from "./WorkflowActions"

/** The run history's order: newest first, oldest first, or by status. */
export const RunHistorySort: Component<{
  value: RunSortOrder
  onChange: (order: RunSortOrder) => void
}> = (props) => {
  const t = useT()
  return (
    <label class="flex items-center gap-2">
      <span class={helperText}>
        <T>Sort</T>
      </span>
      <select
        data-slot="input"
        data-testid="run-history-sort"
        class={cn(fieldControl, "w-auto")}
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value as RunSortOrder)}
      >
        <option class="bg-background text-foreground" value="newest">
          {t(msg("Newest first"))}
        </option>
        <option class="bg-background text-foreground" value="oldest">
          {t(msg("Oldest first"))}
        </option>
        <option class="bg-background text-foreground" value="status">
          {t(msg("By status"))}
        </option>
      </select>
    </label>
  )
}
