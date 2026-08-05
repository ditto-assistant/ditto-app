import { For, type JSX, Show } from "solid-js"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"

interface V2SurfaceLandingAction {
  detail: string
  icon: V2IconName
  label: string
  onClick: () => void
  primary?: boolean
}

interface V2SurfaceLandingProps {
  actions: V2SurfaceLandingAction[]
  ariaLabel: string
  description: string
  eyebrow: string
  icon: V2IconName
  note?: string
  status?: JSX.Element
  title: string
}

export default function V2SurfaceLanding(props: V2SurfaceLandingProps) {
  return (
    <section class="v2-surface-landing" aria-label={props.ariaLabel}>
      <div class="v2-surface-landing-layout">
        <div class="v2-surface-landing-intro">
          <span class="v2-surface-landing-mark" aria-hidden="true">
            <V2Icon name={props.icon} />
          </span>
          <header class="v2-surface-landing-heading">
            <p>{props.eyebrow}</p>
            <h1>{props.title}</h1>
            <p>{props.description}</p>
          </header>
          <Show when={props.status}>
            <div class="v2-surface-landing-status">{props.status}</div>
          </Show>
        </div>

        <div class="v2-surface-landing-actions">
          <For each={props.actions}>
            {(action) => (
              <button
                type="button"
                classList={{ "is-primary": Boolean(action.primary) }}
                onClick={action.onClick}
              >
                <span aria-hidden="true">
                  <V2Icon name={action.icon} />
                </span>
                <span>
                  <strong>{action.label}</strong>
                  <small>{action.detail}</small>
                </span>
                <V2Icon name="forward" />
              </button>
            )}
          </For>
        </div>

        <Show when={props.note}>
          <p class="v2-surface-landing-note">{props.note}</p>
        </Show>
      </div>
    </section>
  )
}
