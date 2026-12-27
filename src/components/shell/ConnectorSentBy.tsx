import { type Component, Show } from "solid-js"
import type { ConnectorSendOrigin } from "@/api/connectorSendOrigins"
import { useOptionalThreads } from "@/hooks/useThreads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, type TranslateFn, useT } from "@/i18n"

const isMainThread = (id: string) => id === "main" || id.startsWith("main:")

/** "Sent by Scout · Approved", in the owner's words. */
export function sentByLabel(origin: ConnectorSendOrigin, t: TranslateFn) {
  const name =
    origin.name ||
    (origin.kind === "agent" && isMainThread(origin.threadId) ? "Ditto" : "")
  const sender = name
    ? t(msg("Sent by {{name}}"), { name })
    : origin.kind === "workflow"
      ? t(msg("Sent by a workflow"))
      : origin.kind === "endpoint"
        ? t(msg("Sent by an app using your API key"))
        : t(msg("Sent by an agent"))
  const permission =
    origin.authorization === "approved"
      ? t(msg("Approved"))
      : origin.authorization === "always_allowed"
        ? t(msg("Always allowed"))
        : origin.authorization === "warned" ||
            origin.authorization === "not_held"
          ? t(msg("Sent without asking"))
          : ""
  return permission ? `${sender} · ${permission}` : sender
}

/**
 * Under the owner's own message: which agent or workflow sent it, and what let
 * it send. Only the owner sees this; it is not part of the message.
 */
const ConnectorSentBy: Component<{ origin: ConnectorSendOrigin }> = (props) => {
  const t = useT()
  // Cards rendered outside the app shell have no chat to open.
  const surfaces = useOptionalThreads() ? useSurfaceCoordinator() : undefined
  const activeKgID = useActiveGraphKgID()
  const label = () => sentByLabel(props.origin, t)
  const canOpen = () =>
    !!surfaces &&
    !!props.origin.agentId &&
    !!props.origin.threadId &&
    // A chat in another Space cannot open from this one.
    props.origin.kgId === activeKgID()
  const open = () =>
    isMainThread(props.origin.threadId)
      ? surfaces?.openMainAgent()
      : surfaces?.openThread(props.origin.threadId)
  return (
    <Show
      when={canOpen()}
      fallback={
        <span class="connector-sent-by" data-testid="connector-sent-by">
          {label()}
        </span>
      }
    >
      <button
        type="button"
        class="connector-sent-by is-link"
        data-testid="connector-sent-by"
        title={t(msg("Open the chat that sent this"))}
        onClick={(event) => {
          event.stopPropagation()
          open()
        }}
      >
        {label()}
      </button>
    </Show>
  )
}

export default ConnectorSentBy
