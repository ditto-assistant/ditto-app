import { Collapsible as CollapsiblePrimitive } from "@kobalte/core/collapsible"

import type { ComponentProps, JSX } from "@solidjs/web"

function Collapsible(
  props: ComponentProps<typeof CollapsiblePrimitive> & {
    children?: JSX.Element
  }
) {
  return (
    <CollapsiblePrimitive data-slot="collapsible" {...props}>
      {props.children}
    </CollapsiblePrimitive>
  )
}

function CollapsibleTrigger(
  props: ComponentProps<typeof CollapsiblePrimitive.Trigger> & {
    children?: JSX.Element
  }
) {
  return (
    <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props}>
      {props.children}
    </CollapsiblePrimitive.Trigger>
  )
}

function CollapsibleContent(
  props: ComponentProps<typeof CollapsiblePrimitive.Content> & {
    children?: JSX.Element
  }
) {
  return (
    <CollapsiblePrimitive.Content data-slot="collapsible-content" {...props}>
      {props.children}
    </CollapsiblePrimitive.Content>
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
