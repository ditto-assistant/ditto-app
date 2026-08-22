import { Component, JSX, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface V2SettingsPageProps {
  children: JSX.Element
  class?: string
}

export const V2SettingsPage: Component<V2SettingsPageProps> = (props) => (
  <div class={cn("v2-settings-page", props.class)}>{props.children}</div>
)

interface V2SettingsIntroProps {
  title: JSX.Element
  description?: JSX.Element
  action?: JSX.Element
  class?: string
}

export const V2SettingsIntro: Component<V2SettingsIntroProps> = (props) => (
  <header class={cn("v2-settings-intro", props.class)}>
    <div class="v2-settings-intro-copy">
      <h2>{props.title}</h2>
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

export const V2SettingsGroup: Component<V2SettingsGroupProps> = (props) => (
  <section
    class={cn("v2-settings-group", props.class)}
    aria-labelledby={props.labelledBy}
  >
    <Show when={props.title || props.description || props.action}>
      <div class="v2-settings-group-heading">
        <div class="min-w-0">
          <Show when={props.title}>
            <h3 id={props.labelledBy}>{props.title}</h3>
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

interface V2SettingsRowProps {
  title?: JSX.Element
  description?: JSX.Element
  icon?: JSX.Element
  children?: JSX.Element
  action?: JSX.Element
  class?: string
  as?: "div" | "li"
}

export const V2SettingsRow: Component<V2SettingsRowProps> = (props) => {
  const body = (
    <>
      <Show when={props.icon}>
        <span class="v2-settings-row-icon">{props.icon}</span>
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
      <Show when={props.action}>
        <span class="v2-settings-row-action">{props.action}</span>
      </Show>
    </>
  )

  return props.as === "li" ? (
    <li class={cn("v2-settings-row", props.class)}>{body}</li>
  ) : (
    <div class={cn("v2-settings-row", props.class)}>{body}</div>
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
