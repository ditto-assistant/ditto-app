import { ChevronDown } from "lucide-solid"
import { For } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export interface ThemedSelectOption<T extends string> {
  value: T
  label: string
}

/**
 * Themed single-select built on the app's dropdown menu (never a native
 * <select>, which ignores the theme). Promoted from the inference endpoints
 * settings so agent, key and OAuth forms share one control.
 */
export function ThemedSelect<T extends string>(props: {
  id?: string
  value: T
  options: ThemedSelectOption<T>[]
  onChange: (value: T) => void
  class?: string
  placeholder?: string
  "aria-label"?: string
}) {
  const current = () => props.options.find((o) => o.value === props.value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        id={props.id}
        aria-label={props["aria-label"]}
        class={cn(
          "flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-sm",
          props.class
        )}
      >
        <span class="truncate">
          {current()?.label ?? props.placeholder ?? props.value}
        </span>
        <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="min-w-[12rem]">
        <DropdownMenuRadioGroup
          value={props.value}
          onChange={(v) => props.onChange(v as T)}
        >
          <For each={props.options}>
            {(o) => (
              <DropdownMenuRadioItem value={o.value}>
                {o.label}
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default ThemedSelect
