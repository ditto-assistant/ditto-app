import { ArrowLeft, ChevronDown, Trash2 } from "lucide-solid"
import { type Component, omit, Show } from "solid-js"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { ComponentProps, JSX } from "@solidjs/web"

/**
 * One button system and one spacing scale for every workflow surface: the
 * chat chip and cards, the Workflows page, the review editor, the workflow
 * page and the run page.
 *
 * Actions, in the order they sit in a row:
 * 1. Primary: filled, one per card or view (`PrimaryAction`).
 * 2. Secondary: outlined (`SecondaryAction`).
 * 3. Tertiary and inline: a small soft-filled button (`TextAction`).
 * Every action looks like a button. Nothing a person can press is styled as
 * a line of text.
 * Deleting is never filled: a trash icon, alone in a dense row or beside its
 * label (`DeleteAction`).
 *
 * Buttons carry a label and no icon; the only icons are a busy spinner, the
 * trash, a disclosure's chevron and a back arrow.
 *
 * The shell resets `font` and `color` on every button, so a plain `text-sm`
 * or `text-foreground` loses and a button takes its parent's size and colour.
 * Sizes and colours here are marked important so an action reads the same in
 * a 12px helper line, a 14px form and a 16px chat.
 */

/** Card and page actions: 32px tall, 44px on a phone, 14px label. */
const ACTION_SIZE = "min-h-11 min-w-11 text-sm! md:min-h-8 md:min-w-8"

/**
 * The outline variant's border follows the input colour, which in the dark
 * themes is the card colour and disappears. Workflow buttons use the border
 * colour so the outline is there in every theme.
 */
const OUTLINE = "border-border dark:border-border"

type ButtonProps = ComponentProps<"button"> & { class?: string }

/**
 * The one filled action of a card or view: what moves the person forward.
 *
 * `quiet` renders it as a secondary action without replacing the button. It is
 * for an action that gives up the lead for a while (Create, while Try comes
 * first): the same element stays, so focus and anything pointing at it do too.
 */
export const PrimaryAction: Component<ButtonProps & { quiet?: boolean }> = (
  props
) => {
  const local = props
  const rest = omit(props, "class", "quiet")
  return (
    <Button
      size="sm"
      variant={local.quiet ? "outline" : "default"}
      {...rest}
      class={cn(ACTION_SIZE, local.quiet && OUTLINE, local.class)}
    />
  )
}

/** Every other button in an action row: outlined, same height and type. */
export const SecondaryAction: Component<ButtonProps> = (props) => {
  const local = props
  const rest = omit(props, "class")
  return (
    <Button
      size="sm"
      variant="outline"
      {...rest}
      class={cn(ACTION_SIZE, OUTLINE, local.class)}
    />
  )
}

/**
 * An action that goes to another place in the app: a link with the primary
 * look (`primary`) or the secondary one.
 */
export const LinkAction: Component<
  ComponentProps<"a"> & { class?: string; primary?: boolean }
> = (props) => {
  const rest = omit(props, "class", "primary")
  return (
    <a
      {...rest}
      class={cn(
        buttonVariants({
          variant: props.primary ? "default" : "outline",
          size: "sm",
        }),
        ACTION_SIZE,
        !props.primary && OUTLINE,
        props.class
      )}
    />
  )
}

/** The secondary look, for a host that isn't a `Button` (a menu trigger). */
export const secondaryActionClass = cn(
  buttonVariants({ variant: "outline", size: "sm" }),
  ACTION_SIZE,
  OUTLINE
)

// On the icon and label, not the button: the shell's `color: inherit` on
// buttons is unlayered and beats a utility class.
const DANGER = "text-[var(--app-danger,var(--destructive))]"

/**
 * Delete or remove: a trash icon in the danger colour, never filled. With no
 * children it is icon-only and needs an `aria-label`; with children the label
 * follows the icon.
 */
export const DeleteAction: Component<ButtonProps> = (props) => {
  const local = props
  const rest = omit(props, "class", "children")
  return (
    <Button
      size="sm"
      variant="ghost"
      {...rest}
      class={cn(ACTION_SIZE, !local.children && "px-0", local.class)}
    >
      <Trash2 size={15} aria-hidden="true" class={DANGER} />
      <Show when={local.children}>
        <span class={DANGER}>{local.children}</span>
      </Show>
    </Button>
  )
}

/**
 * The small-button look, shared by `TextAction` and by labels that sit inside
 * a larger button (a run step's "Show data"): 28px tall, soft fill, 14px
 * label.
 */
export const textActionLook =
  "inline-flex h-7 items-center gap-1 rounded-md bg-secondary px-2.5 text-sm! leading-5 font-medium text-secondary-foreground! whitespace-nowrap"

/**
 * A tertiary or inline action (Edit, Show code, Undo, Try again): a small
 * soft-filled button wherever it appears. It is 28px tall; the 44px hit area
 * is an overlay. `disclosure` adds the chevron of something that opens in
 * place (pair it with `aria-expanded`).
 */
export const TextAction: Component<
  ButtonProps & { disclosure?: boolean; open?: boolean }
> = (props) => {
  const local = props
  const rest = omit(props, "class", "children", "disclosure", "open")
  return (
    <button
      type="button"
      {...rest}
      class={cn(
        textActionLook,
        "relative min-h-0! min-w-0! shrink-0 align-middle transition-colors after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:bg-accent hover:text-accent-foreground! focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none",
        local.class
      )}
    >
      {local.children}
      <Show when={local.disclosure}>
        <ChevronDown
          size={14}
          aria-hidden="true"
          class={cn(
            "shrink-0 transition-transform motion-reduce:transition-none",
            local.open && "rotate-180"
          )}
        />
      </Show>
    </button>
  )
}

/** The way back out of a view: one quiet line above its title. */
export const BackAction: Component<ButtonProps> = (props) => {
  const local = props
  const rest = omit(props, "class", "children")
  return (
    <button
      type="button"
      {...rest}
      class={cn(
        "flex min-h-11 w-fit items-center gap-1.5 self-start rounded-sm text-sm! text-muted-foreground! transition-colors hover:text-foreground! focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8",
        local.class
      )}
    >
      <ArrowLeft size={14} aria-hidden="true" />
      {local.children}
    </button>
  )
}

/**
 * A row of actions: primary first, then secondary, then text actions. It is
 * tall enough (44px on a phone, 32px otherwise) that a text action alone in
 * it is still easy to hit.
 */
export const ActionRow: Component<
  JSX.HTMLAttributes<HTMLDivElement> & { class?: string }
> = (props) => {
  const local = props
  const rest = omit(props, "class")
  return (
    <div
      {...rest}
      class={cn(
        "flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 md:min-h-8",
        local.class
      )}
    />
  )
}

// ---- Spacing, containers and type -----------------------------------------
// Scale: 4, 8, 12, 16, 24. `gap-y-6` rather than `gap-6`: the settings shell
// rewrites `.gap-6` to 16px.

/** A view: its sections, 24px apart. */
export const viewStack = "flex flex-col gap-y-6"
/** A section: its heading and blocks, 12px apart. */
export const sectionStack = "flex flex-col gap-3"
/** A card: 12px radius, 16px padding, one border. */
export const cardBox = "rounded-xl border border-border bg-card p-4"
/** A note or sub-panel inside a card or section: 8px radius, 12px padding. */
export const insetBox = "rounded-lg border border-border bg-muted/30 p-3"

/** A view's title (the workflow's name): 20px. */
export const viewTitle = "text-xl font-semibold text-pretty"
/** A section's heading (Steps, Run history): 14px, quiet. */
export const sectionHeading = "text-sm font-medium text-muted-foreground"
/** A card or row's title (a workflow's name): 16px. */
export const cardTitle = "text-base font-medium"
/** A step's title inside a section: 14px. */
export const itemTitle = "text-sm font-medium"
/** Helper text under a line or a field: 12px. */
export const helperText = "text-xs text-muted-foreground"
/** A field: label, control and helper 4px apart; the label is 14px. */
export const fieldStack = "flex min-w-0 flex-col gap-1"
// Important: the shell sets every `<label>` to regular weight.
export const fieldLabel = "text-sm font-semibold!"
/** A native control (a select) sized and drawn like `Input`. */
export const fieldControl =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base md:min-h-9 md:text-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 touch:focus-visible:border-ring aria-invalid:border-destructive"
