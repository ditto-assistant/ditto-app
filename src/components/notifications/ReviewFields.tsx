import { type Component, For, Match, Show, Switch } from "solid-js"
import type { ReviewField, ReviewValue } from "./approvalReview"
import "./ApprovalReview.css"

const FieldValue: Component<{ value: ReviewValue }> = (props) => {
  const text = () => (props.value.kind === "text" ? props.value : undefined)
  const items = () =>
    props.value.kind === "list" ? props.value.items : undefined
  const fields = () =>
    props.value.kind === "group" ? props.value.fields : undefined
  return (
    <Switch>
      <Match when={text()}>
        {(value) => (
          <span dir="auto" title={value().exact}>
            {value().text}
          </span>
        )}
      </Match>
      <Match when={items()}>
        {(list) => (
          <ul class="review-list">
            <For each={list()}>
              {(item) => (
                <li>
                  <FieldValue value={item} />
                </li>
              )}
            </For>
          </ul>
        )}
      </Match>
      <Match when={fields()}>
        {(group) => <ReviewFields fields={group()} />}
      </Match>
    </Switch>
  )
}

/** Labels and values, as a person reads them. */
export const ReviewFields: Component<{
  fields: readonly ReviewField[]
  /** Keep each value to a few lines. */
  short?: boolean
}> = (props) => (
  <Show when={props.fields.length > 0}>
    <dl class={["review-fields", { "is-short": !!props.short }]}>
      <For each={props.fields}>
        {(field) => (
          <div data-nested={field.value.kind === "group" ? "true" : undefined}>
            <dt>{field.label}</dt>
            <dd>
              <FieldValue value={field.value} />
            </dd>
          </div>
        )}
      </For>
    </dl>
  </Show>
)
