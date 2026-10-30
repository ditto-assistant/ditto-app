import { Component, createUniqueId, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

interface V2SettingsPageProps {
  children: JSX.Element
  class?: string
}

export const V2SettingsPage: Component<V2SettingsPageProps> = (props) => (
  <div class={cn("v2-settings-page", props.class)}>{props.children}</div>
)

interface V2SettingsIntroProps {
  headingLevel?: 1 | 2
  title?: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  class?: string
}

export const V2SettingsIntro: Component<V2SettingsIntroProps> = (props) => (
  <header class={cn("v2-settings-intro", props.class)}>
    <div class="v2-settings-intro-copy">
      <Show when={props.title}>
        <Dynamic component={props.headingLevel === 1 ? "h1" : "h2"}>
          {props.title}
        </Dynamic>
      </Show>
      <Show when={props.description}>
        <p>{props.description}</p>
      </Show>
    </div>
    <Show when={props.action}>
      <div class="v2-settings-intro-action">{props.action}</div>
    </Show>
  </header>
)

interface V2SettingsGroupProps {
  title?: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  children: JSX.Element
  class?: string
  bodyClass?: string
  labelledBy?: string
}

export const V2SettingsGroup: Component<V2SettingsGroupProps> = (props) => {
  const generatedHeadingId = createUniqueId()
  const headingId = (): string | undefined =>
    props.labelledBy ?? (props.title ? generatedHeadingId : undefined)

  return (
    <section
      class={cn("v2-settings-group", props.class)}
      aria-labelledby={headingId()}
    >
      <Show when={props.title || props.description || props.action}>
        <div class="v2-settings-group-heading">
          <div class="min-w-0">
            <Show when={props.title}>
              <h3 id={headingId()}>{props.title}</h3>
            </Show>
            <Show when={props.description}>
              <p>{props.description}</p>
            </Show>
          </div>
          <Show when={props.action}>
            <div class="v2-settings-group-action">{props.action}</div>
          </Show>
        </div>
      </Show>
      <div class={cn("v2-settings-group-body", props.bodyClass)}>
        {props.children}
      </div>
    </section>
  )
}

export type V2SettingsRowTone = "neutral" | "positive" | "warning" | "danger"

type V2SettingsRowRole = "alert" | "note" | "status"

interface V2SettingsRowContentProps {
  title?: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  iconStyle?: "framed" | "bare"
  children?: JSX.Element
  action?: JSX.Element
  trailing?: JSX.Element
  groupMeta?: boolean
}

const V2SettingsRowContent: Component<V2SettingsRowContentProps> = (props) => (
  <>
    <Show when={props.icon}>
      <span
        class={cn(
          "v2-settings-row-icon",
          props.iconStyle === "bare" && "v2-settings-row-icon-bare"
        )}
      >
        {props.icon}
      </span>
    </Show>
    <Show when={props.title || props.description}>
      <span class="v2-settings-row-copy">
        <Show when={props.title}>
          <span class="v2-settings-row-title">{props.title}</span>
        </Show>
        <Show when={props.description}>
          <span class="v2-settings-row-description">{props.description}</span>
        </Show>
      </span>
    </Show>
    <Show when={props.children}>
      <span class="v2-settings-row-content">{props.children}</span>
    </Show>
    <Show
      when={props.groupMeta && (props.action || props.trailing)}
      fallback={
        <>
          <Show when={props.action}>
            <span class="v2-settings-row-action">{props.action}</span>
          </Show>
          <Show when={props.trailing}>
            <span class="v2-settings-row-trailing">{props.trailing}</span>
          </Show>
        </>
      }
    >
      <span class="v2-settings-row-meta">
        <Show when={props.action}>
          <span class="v2-settings-row-action">{props.action}</span>
        </Show>
        <Show when={props.trailing}>
          <span class="v2-settings-row-trailing">{props.trailing}</span>
        </Show>
      </span>
    </Show>
  </>
)

interface V2SettingsRowProps {
  title?: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  iconStyle?: "framed" | "bare"
  children?: JSX.Element
  action?: JSX.Element
  class?: string
  as?: "div" | "li"
  tone?: V2SettingsRowTone
  role?: V2SettingsRowRole
  ariaLive?: "off" | "polite" | "assertive"
}

export const V2SettingsRow: Component<V2SettingsRowProps> = (props) => (
  <Dynamic
    component={props.as ?? "div"}
    class={cn("v2-settings-row", props.class)}
    data-tone={props.tone ?? "neutral"}
    role={props.role}
    aria-live={props.ariaLive}
  >
    <V2SettingsRowContent
      title={props.title}
      description={props.description}
      icon={props.icon}
      iconStyle={props.iconStyle}
      action={props.action}
    >
      {props.children}
    </V2SettingsRowContent>
  </Dynamic>
)

interface V2SettingsActionRowCommonProps extends V2SettingsRowProps {
  ariaLabel: string
  ariaControls?: string
  ariaExpanded?: boolean
  ariaHaspopup?: JSX.HTMLAttributes<HTMLElement>["aria-haspopup"]
  trailing?: JSX.Element
}

type V2SettingsActionRowProps = V2SettingsActionRowCommonProps &
  (
    | {
        href: string
        onActivate?: never
        disabled?: never
        target?: JSX.AnchorHTMLAttributes<HTMLAnchorElement>["target"]
        rel?: string
      }
    | {
        href?: never
        onActivate: () => void
        disabled?: boolean
        target?: never
        rel?: never
      }
  )

/**
 * A semantic, whole-row destination with optional controls kept outside its
 * primary hit target. The stretched button/link remains a sibling of the
 * trailing controls, so consumers never need invalid nested interactions.
 */
export const V2SettingsActionRow: Component<V2SettingsActionRowProps> = (
  props
) => (
  <Dynamic
    component={props.as ?? "div"}
    class={cn("v2-settings-row", "v2-settings-action-row", props.class)}
    data-tone={props.tone ?? "neutral"}
    data-has-icon={props.icon ? "true" : "false"}
    role={props.role}
    aria-live={props.ariaLive}
  >
    <Show
      when={props.href}
      fallback={
        <button
          type="button"
          class="v2-settings-row-open"
          aria-label={props.ariaLabel}
          aria-controls={props.ariaControls}
          aria-expanded={
            props.ariaExpanded === undefined
              ? undefined
              : props.ariaExpanded
                ? "true"
                : "false"
          }
          aria-haspopup={props.ariaHaspopup}
          disabled={props.disabled}
          onClick={() => props.onActivate?.()}
        />
      }
    >
      {(href) => (
        <a
          class="v2-settings-row-open"
          href={href()}
          target={props.target}
          rel={props.rel}
          aria-label={props.ariaLabel}
          aria-controls={props.ariaControls}
          aria-expanded={
            props.ariaExpanded === undefined
              ? undefined
              : props.ariaExpanded
                ? "true"
                : "false"
          }
          aria-haspopup={props.ariaHaspopup}
        />
      )}
    </Show>
    <V2SettingsRowContent
      title={props.title}
      description={props.description}
      icon={props.icon}
      iconStyle={props.iconStyle}
      action={props.action}
      trailing={props.trailing}
      groupMeta
    >
      {props.children}
    </V2SettingsRowContent>
  </Dynamic>
)

interface V2SettingsDisclosureProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  title: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  iconStyle?: "framed" | "bare"
  action?: JSX.Element
  children: JSX.Element
  id?: string
  class?: string
  contentClass?: string
  tone?: V2SettingsRowTone
}

/** A controlled disclosure that reads as rows, not a card nested in a card. */
export const V2SettingsDisclosure: Component<V2SettingsDisclosureProps> = (
  props
) => {
  const generatedContentId = createUniqueId()
  const contentId = (): string => props.id ?? generatedContentId

  return (
    <div
      class={cn("v2-settings-disclosure", props.open && "is-open", props.class)}
    >
      <V2SettingsActionRow
        title={props.title}
        description={props.description}
        icon={props.icon}
        iconStyle={props.iconStyle}
        action={props.action}
        trailing={
          <span class="v2-settings-disclosure-indicator" aria-hidden="true" />
        }
        tone={props.tone}
        ariaLabel={props.label}
        ariaControls={contentId()}
        ariaExpanded={props.open}
        onActivate={() => props.onOpenChange(!props.open)}
      />
      <Show when={props.open}>
        <div
          id={contentId()}
          class={cn("v2-settings-disclosure-content", props.contentClass)}
        >
          {props.children}
        </div>
      </Show>
    </div>
  )
}

interface V2SettingsEmptyProps {
  title: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  icon?: JSX.Element
  class?: string
}

export const V2SettingsEmpty: Component<V2SettingsEmptyProps> = (props) => (
  <div class={cn("v2-settings-empty", props.class)}>
    <Show when={props.icon}>
      <span class="v2-settings-empty-icon">{props.icon}</span>
    </Show>
    <div class="v2-settings-empty-copy">
      <p class="v2-settings-empty-title">{props.title}</p>
      <Show when={props.description}>
        <p class="v2-settings-empty-description">{props.description}</p>
      </Show>
    </div>
    <Show when={props.action}>
      <div class="v2-settings-empty-action">{props.action}</div>
    </Show>
  </div>
)
