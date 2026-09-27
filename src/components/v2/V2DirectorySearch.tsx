import type { Component } from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import { cn } from "@/lib/utils"

interface V2DirectorySearchProps {
  value: string
  onInput: (value: string) => void
  placeholder: string
  ariaLabel?: string
  class?: string
}

/** A shared filter field for the Agents, Connections, and Models directories. */
export const V2DirectorySearch: Component<V2DirectorySearchProps> = (props) => (
  <label class={cn("v2-directory-search", props.class)}>
    <span class="sr-only">{props.ariaLabel ?? props.placeholder}</span>
    <V2Icon name="search" aria-hidden="true" />
    <input
      class="v2-directory-search-input"
      type="search"
      value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
      placeholder={props.placeholder}
    />
  </label>
)
