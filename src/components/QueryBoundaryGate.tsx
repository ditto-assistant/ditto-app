import { type Component, type JSX, Show } from "solid-js"

const QueryError: Component<{ error: unknown }> = (props) => {
  throw props.error instanceof Error
    ? props.error
    : new Error("Unable to load data.")
}

export const QueryBoundaryGate: Component<{
  children: JSX.Element
  error: unknown
  isError: boolean
  isPending: boolean
  pendingFallback: JSX.Element
}> = (props) => (
  <Show when={!props.isPending} fallback={props.pendingFallback}>
    <Show when={!props.isError} fallback={<QueryError error={props.error} />}>
      {props.children}
    </Show>
  </Show>
)
