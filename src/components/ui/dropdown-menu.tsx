import { DropdownMenu as DropdownMenuPrimitive } from "@kobalte/core/dropdown-menu"
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-solid"
import { createContext, createSignal, omit, useContext } from "solid-js"

import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { useDialogOverlayMount } from "@/lib/overlayMount"
import { watchBottomEdge } from "@/lib/scrollEdges"
import { cn } from "@/lib/utils"
import type { ComponentProps } from "@solidjs/web"

/** Tells the menu which kind of pointer pressed its trigger last. */
const TriggerPressContext = createContext<(pointerType: string) => void>(
  () => {}
)

/**
 * Kobalte takes popper `placement` here (not on the content), e.g. "top-end"
 * for a trigger anchored to the bottom of the viewport, alongside controlled
 * `open` / `onOpenChange`.
 *
 * A menu opened by touch that fits on neither side of its trigger slides over
 * it, so a phone shows the whole menu. Touch only: a mouse opens the menu on
 * press, and its release would pick whichever item landed under the pointer.
 */
function DropdownMenu(props: ComponentProps<typeof DropdownMenuPrimitive>) {
  const [touched, setTouched] = createSignal(false)
  return (
    <TriggerPressContext value={(type) => setTouched(type === "touch")}>
      <DropdownMenuPrimitive overlap={touched()} {...props} />
    </TriggerPressContext>
  )
}

/**
 * A menu too tall for the screen scrolls, and its scrollbar hides until used.
 * Fade its bottom edge while there is more below, and keep an item reached by
 * keyboard clear of the fade.
 */
const markMenuEdge = (menu: HTMLElement) => void watchBottomEdge(menu)
const MENU_EDGE_FADE =
  "data-scroll-end:scroll-pb-10 data-scroll-end:after:pointer-events-none data-scroll-end:after:sticky data-scroll-end:after:-bottom-2 data-scroll-end:after:-mx-1.5 data-scroll-end:after:-mt-10 data-scroll-end:after:block data-scroll-end:after:h-10 data-scroll-end:after:bg-inherit data-scroll-end:after:mask-t-from-0% data-scroll-end:after:content-['']"

/** Inside a dialog, joins the dialog's layer unless `mount` says otherwise. */
function DropdownMenuPortal(
  props: ComponentProps<typeof DropdownMenuPrimitive.Portal>
) {
  const dialogMount = useDialogOverlayMount()
  return (
    <DropdownMenuPrimitive.Portal
      {...(dialogMount ? { mount: dialogMount } : {})}
      {...props}
    />
  )
}

function DropdownMenuTrigger(
  props: ComponentProps<typeof DropdownMenuPrimitive.Trigger>
) {
  const local = props
  const rest = omit(props, "children", "ref")
  const pressed = useContext(TriggerPressContext)
  return (
    <DropdownMenuPrimitive.Trigger
      ref={[
        (trigger: HTMLElement) =>
          trigger.addEventListener("pointerdown", (event) =>
            pressed(event.pointerType)
          ),
        local.ref,
      ]}
      {...rest}
    >
      {local.children}
    </DropdownMenuPrimitive.Trigger>
  )
}

function DropdownMenuContent(
  props: ComponentProps<typeof DropdownMenuPrimitive.Content> & {
    gapSize?: number
    /** Renders the menu inside this element instead of the overlay layer. */
    mount?: HTMLElement
  }
) {
  const local = props
  const rest = omit(props, "class", "gapSize", "children", "mount", "ref")
  const overlayMount = useDialogOverlayMount() ?? getInteractiveOverlayRoot()
  return (
    // Inside a dialog, mount into the dialog's own layer so the menu paints
    // above it (see overlayMount.ts). Elsewhere, mount into the interactive
    // overlay root (not <body>) so the menu stays clickable when opened above
    // an open modal. Modals isolate the background
    // by marking every other <body> child `inert` + `aria-hidden` (see
    // modal-accessibility.ts); a portal landing directly in <body> would be
    // inerted and swallow all taps — most visibly on mobile, where toolbar
    // actions collapse into this menu (the inline buttons are desktop-only).
    <DropdownMenuPrimitive.Portal mount={local.mount ?? overlayMount}>
      <DropdownMenuPrimitive.Content
        ref={[markMenuEdge, local.ref]}
        data-slot="dropdown-menu-content"
        gapSize={local.gapSize ?? 4}
        class={cn(
          "bg-popover text-foreground data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 data-[closed]:zoom-out-95 data-[expanded]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--kb-popper-content-available-height) min-w-[min(12rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] origin-(--kb-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border-none shadow-surface ring-1 ring-border p-1.5",
          MENU_EDGE_FADE,
          local.class
        )}
        {...rest}
      >
        {local.children}
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup(
  props: ComponentProps<typeof DropdownMenuPrimitive.Group>
) {
  return <DropdownMenuPrimitive.Group {...props} />
}

/**
 * An item's action runs on pointerup, before a tap's click. When the action
 * removes the menu (Remove from favorites takes its whole row away), that click
 * would land on whatever is underneath. Cancelling touchend drops the click.
 */
function dropTapOnceRemoved(item: HTMLElement) {
  item.addEventListener("touchend", (event) => {
    if (!item.isConnected && event.cancelable) event.preventDefault()
  })
}

/**
 * Run the item's action from `onSelect`. The menu handles Enter and Space
 * itself and never sends a click, so an `onClick` action works by mouse only.
 */
function DropdownMenuItem(
  props: ComponentProps<typeof DropdownMenuPrimitive.Item> & {
    onClick?: never
    inset?: boolean
    variant?: "default" | "destructive"
  }
) {
  const local = props
  const rest = omit(props, "class", "inset", "variant", "children", "ref")
  return (
    <DropdownMenuPrimitive.Item
      ref={[dropTapOnceRemoved, local.ref]}
      data-inset={local.inset}
      data-variant={local.variant ?? "default"}
      class={cn(
        "focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:!text-destructive [&_svg:not([class*='text-'])]:text-muted-foreground relative flex cursor-default items-center gap-2 min-h-9 rounded-lg px-2.5 py-2 text-sm font-medium [@media(pointer:coarse)]:min-h-11 outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 transition-colors",
        local.class
      )}
      {...rest}
    >
      {local.children}
    </DropdownMenuPrimitive.Item>
  )
}

function DropdownMenuCheckboxItem(
  props: ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>
) {
  const local = props
  const rest = omit(props, "class", "children", "checked")
  return (
    <DropdownMenuPrimitive.CheckboxItem
      class={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 min-h-9 rounded-lg py-2 pr-3 pl-8 text-sm [@media(pointer:coarse)]:min-h-11 outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        local.class
      )}
      checked={local.checked}
      {...rest}
    >
      <span class="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon class="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {local.children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup(
  props: ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>
) {
  return <DropdownMenuPrimitive.RadioGroup {...props} />
}

function DropdownMenuRadioItem(
  props: ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
    /**
     * "leading" (default) draws the dot before the label; "none" leaves the
     * mark to the children, which place a DropdownMenuItemIndicator.
     */
    indicator?: "leading" | "none"
  }
) {
  const local = props
  const rest = omit(props, "class", "children", "indicator")
  const leading = () => (local.indicator ?? "leading") === "leading"
  return (
    <DropdownMenuPrimitive.RadioItem
      class={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 min-h-9 rounded-lg py-2 pr-3 text-sm [@media(pointer:coarse)]:min-h-11 outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        leading() ? "pl-8" : "pl-2.5",
        local.class
      )}
      {...rest}
    >
      {leading() && (
        <span class="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
          <DropdownMenuPrimitive.ItemIndicator>
            <CircleIcon class="size-2 fill-current" />
          </DropdownMenuPrimitive.ItemIndicator>
        </span>
      )}
      {local.children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

/**
 * The checked-state indicator for a radio or checkbox item, for items that
 * place their own mark (e.g. a trailing checkmark) instead of the built-in
 * leading one. Renders only while its item is checked.
 */
function DropdownMenuItemIndicator(
  props: ComponentProps<typeof DropdownMenuPrimitive.ItemIndicator>
) {
  return <DropdownMenuPrimitive.ItemIndicator {...props} />
}

function DropdownMenuLabel(
  props: ComponentProps<typeof DropdownMenuPrimitive.GroupLabel> & {
    inset?: boolean
  }
) {
  const local = props
  const rest = omit(props, "class", "inset", "children")
  return (
    <DropdownMenuPrimitive.GroupLabel
      data-inset={local.inset}
      class={cn(
        "px-2 py-1.5 text-sm font-medium data-[inset]:pl-8",
        local.class
      )}
      {...rest}
    >
      {local.children}
    </DropdownMenuPrimitive.GroupLabel>
  )
}

function DropdownMenuSeparator(
  props: ComponentProps<typeof DropdownMenuPrimitive.Separator>
) {
  const local = props
  const rest = omit(props, "class")
  return (
    <DropdownMenuPrimitive.Separator
      class={cn("bg-border/40 -mx-1.5 my-1.5 h-px", local.class)}
      {...rest}
    />
  )
}

function DropdownMenuShortcut(props: ComponentProps<"span">) {
  const local = props
  const rest = omit(props, "class", "children")
  return (
    <span
      class={cn(
        "text-muted-foreground ml-auto text-xs tracking-widest",
        local.class
      )}
      {...rest}
    >
      {local.children}
    </span>
  )
}

function DropdownMenuSub(
  props: ComponentProps<typeof DropdownMenuPrimitive.Sub>
) {
  return <DropdownMenuPrimitive.Sub {...props} />
}

function DropdownMenuSubTrigger(
  props: ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
    inset?: boolean
  }
) {
  const local = props
  const rest = omit(props, "class", "inset", "children")
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-inset={local.inset}
      class={cn(
        "focus:bg-accent focus:text-accent-foreground data-[expanded]:bg-accent data-[expanded]:text-accent-foreground flex cursor-default items-center gap-2 min-h-9 rounded-lg px-2.5 py-2 text-sm [@media(pointer:coarse)]:min-h-11 outline-hidden select-none data-[inset]:pl-8",
        local.class
      )}
      {...rest}
    >
      {local.children}
      <ChevronRightIcon class="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent(
  props: ComponentProps<typeof DropdownMenuPrimitive.SubContent>
) {
  const local = props
  const rest = omit(props, "class", "children", "ref")
  const mount = useDialogOverlayMount() ?? getInteractiveOverlayRoot()
  return (
    // Same portal as DropdownMenuContent, and for a second reason: the parent
    // content is `overflow-x-hidden overflow-y-auto`, so a submenu rendered in
    // place is clipped by it and positioned against that scroll box instead of
    // the viewport. Left unportalled it lands off-screen next to a sidebar.
    <DropdownMenuPrimitive.Portal mount={mount}>
      <DropdownMenuPrimitive.SubContent
        ref={[markMenuEdge, local.ref]}
        data-slot="dropdown-menu-sub-content"
        class={cn(
          "bg-popover text-foreground data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0 data-[closed]:zoom-out-95 data-[expanded]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--kb-popper-content-available-height) min-w-[min(12rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] origin-(--kb-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border-none shadow-surface ring-1 ring-border p-1.5",
          MENU_EDGE_FADE,
          local.class
        )}
        {...rest}
      >
        {local.children}
      </DropdownMenuPrimitive.SubContent>
    </DropdownMenuPrimitive.Portal>
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuItemIndicator,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
