import { PageHeading } from "@/components/shell/PageHeading"
import { Component, createUniqueId, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

interface SettingsPageProps {
  children: JSX.Element
  class?: string
}

export const SettingsPage: Component<SettingsPageProps> = (props) => (
  <div class={cn("settings-page", props.class)}>{props.children}</div>
)

interface SettingsIntroProps {
  headingLevel?: 1 | 2
  title?: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  class?: string
}

export const SettingsIntro: Component<SettingsIntroProps> = (props) => (
  <header class={cn("settings-intro", props.class)}>
    <div class="settings-intro-copy">
      <Show when={props.title}>
        <Dynamic component={props.headingLevel === 1 ? PageHeading : "h2"}>
          {props.title}
        </Dynamic>
      </Show>
      <Show when={props.description}>
        <p>{props.description}</p>
      </Show>
    </div>
    <Show when={props.action}>
      <div class="settings-intro-action">{props.action}</div>
    </Show>
  </header>
)

interface SettingsGroupProps {
  title?: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  children: JSX.Element
  class?: string
  bodyClass?: string
  labelledBy?: string
}

export const SettingsGroup: Component<SettingsGroupProps> = (props) => {
  const generatedHeadingId = createUniqueId()
  const headingId = (): string | undefined =>
    props.labelledBy ?? (props.title ? generatedHeadingId : undefined)

  return (
    <section
      class={cn("settings-group", props.class)}
      aria-labelledby={headingId()}
    >
      <Show when={props.title || props.description || props.action}>
        <div class="settings-group-heading">
          <div class="min-w-0">
            <Show when={props.title}>
              <h3 id={headingId()} class="settings-group-title">
                {props.title}
              </h3>
            </Show>
            <Show when={props.description}>
              <p>{props.description}</p>
            </Show>
          </div>
          <Show when={props.action}>
            <div class="settings-group-action">{props.action}</div>
          </Show>
        </div>
      </Show>
      <div class={cn("settings-group-body", props.bodyClass)}>
        {props.children}
      </div>
    </section>
  )
}

export type SettingsRowTone = "neutral" | "positive" | "warning" | "danger"

type SettingsRowRole = "alert" | "note" | "status"

interface SettingsRowContentProps {
  title?: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  iconStyle?: "framed" | "bare"
  children?: JSX.Element
  action?: JSX.Element
  trailing?: JSX.Element
  groupMeta?: boolean
}

const SettingsRowContent: Component<SettingsRowContentProps> = (props) => (
  <>
    <Show when={props.icon}>
      <span
        class={cn(
          "settings-row-icon",
          props.iconStyle === "bare" && "settings-row-icon-bare"
        )}
      >
        {props.icon}
      </span>
    </Show>
    <Show when={props.title || props.description}>
      <span class="settings-row-copy">
        <Show when={props.title}>
          <span class="settings-row-title">{props.title}</span>
        </Show>
        <Show when={props.description}>
          <span class="settings-row-description">{props.description}</span>
        </Show>
      </span>
    </Show>
    <Show when={props.children}>
      <span class="settings-row-content">{props.children}</span>
    </Show>
    <Show
      when={props.groupMeta && (props.action || props.trailing)}
      fallback={
        <>
          <Show when={props.action}>
            <span class="settings-row-action">{props.action}</span>
          </Show>
          <Show when={props.trailing}>
            <span class="settings-row-trailing">{props.trailing}</span>
          </Show>
        </>
      }
    >
      <span class="settings-row-meta">
        <Show when={props.action}>
          <span class="settings-row-action">{props.action}</span>
        </Show>
        <Show when={props.trailing}>
          <span class="settings-row-trailing">{props.trailing}</span>
        </Show>
      </span>
    </Show>
  </>
)

interface SettingsRowProps {
  title?: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  iconStyle?: "framed" | "bare"
  children?: JSX.Element
  action?: JSX.Element
  class?: string
  as?: "div" | "li"
  tone?: SettingsRowTone
  role?: SettingsRowRole
  ariaLive?: "off" | "polite" | "assertive"
}

export const SettingsRow: Component<SettingsRowProps> = (props) => (
  <Dynamic
    component={props.as ?? "div"}
    class={cn("settings-row", props.class)}
    data-tone={props.tone ?? "neutral"}
    role={props.role}
    aria-live={props.ariaLive}
  >
    <SettingsRowContent
      title={props.title}
      description={props.description}
      icon={props.icon}
      iconStyle={props.iconStyle}
      action={props.action}
    >
      {props.children}
    </SettingsRowContent>
  </Dynamic>
)

interface SettingsActionRowCommonProps extends SettingsRowProps {
  ariaLabel: string
  ariaControls?: string
  ariaExpanded?: boolean
  ariaHaspopup?: JSX.HTMLAttributes<HTMLElement>["aria-haspopup"]
  /** Defaults to nothing; pass `"chevron"` when the row opens its details. */
  trailing?: JSX.Element | "chevron"
  /** Test id of the stretched button or link, not of the row. */
  openTestId?: string
}

type SettingsActionRowProps = SettingsActionRowCommonProps &
  (
    | {
        href: string
        onActivate?: never
        onActivateKeyDown?: never
        disabled?: never
        target?: JSX.AnchorHTMLAttributes<HTMLAnchorElement>["target"]
        rel?: string
      }
    | {
        href?: never
        onActivate: () => void
        onActivateKeyDown?: (event: KeyboardEvent) => void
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
export const SettingsActionRow: Component<SettingsActionRowProps> = (props) => (
  <Dynamic
    component={props.as ?? "div"}
    class={cn("settings-row", "settings-action-row", props.class)}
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
          class="settings-row-open"
          data-testid={props.openTestId}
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
          onKeyDown={props.onActivateKeyDown}
          onClick={() => props.onActivate?.()}
        />
      }
    >
      {(href) => (
        <a
          class="settings-row-open"
          data-testid={props.openTestId}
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
    <SettingsRowContent
      title={props.title}
      description={props.description}
      icon={props.icon}
      iconStyle={props.iconStyle}
      action={props.action}
      trailing={
        props.trailing === "chevron" ? (
          <span class="settings-row-chevron" aria-hidden="true" />
        ) : (
          props.trailing
        )
      }
      groupMeta
    >
      {props.children}
    </SettingsRowContent>
  </Dynamic>
)

interface SettingsDisclosureProps {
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
  tone?: SettingsRowTone
}

/** A controlled disclosure that reads as rows, not a card nested in a card. */
export const SettingsDisclosure: Component<SettingsDisclosureProps> = (
  props
) => {
  const generatedContentId = createUniqueId()
  const contentId = (): string => props.id ?? generatedContentId

  return (
    <div
      class={cn("settings-disclosure", props.open && "is-open", props.class)}
    >
      <SettingsActionRow
        title={props.title}
        description={props.description}
        icon={props.icon}
        iconStyle={props.iconStyle}
        action={props.action}
        trailing={
          <span class="settings-disclosure-indicator" aria-hidden="true" />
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
          class={cn("settings-disclosure-content", props.contentClass)}
        >
          {props.children}
        </div>
      </Show>
    </div>
  )
}

interface SettingsEmptyProps {
  title: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  icon?: JSX.Element
  class?: string
}

export const SettingsEmpty: Component<SettingsEmptyProps> = (props) => (
  <div class={cn("settings-empty", props.class)}>
    <Show when={props.icon}>
      <span class="settings-empty-icon">{props.icon}</span>
    </Show>
    <div class="settings-empty-copy">
      <p class="settings-empty-title">{props.title}</p>
      <Show when={props.description}>
        <p class="settings-empty-description">{props.description}</p>
      </Show>
    </div>
    <Show when={props.action}>
      <div class="settings-empty-action">{props.action}</div>
    </Show>
  </div>
)
