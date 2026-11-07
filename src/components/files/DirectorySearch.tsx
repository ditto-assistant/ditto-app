import type { Component } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { cn } from "@/lib/utils"

interface DirectorySearchProps {
  value: string
  onInput: (value: string) => void
  placeholder: string
  ariaLabel?: string
  class?: string
}

/** A shared filter field for the Agents, Connections, and Models directories. */
export const DirectorySearch: Component<DirectorySearchProps> = (props) => (
  <label class={cn("directory-search", props.class)}>
    <span class="sr-only">{props.ariaLabel ?? props.placeholder}</span>
    <BrandIcon name="search" aria-hidden="true" />
    <input
      class="directory-search-input"
      type="search"
      value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
      placeholder={props.placeholder}
    />
  </label>
)
