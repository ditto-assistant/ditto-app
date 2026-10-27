import { createUniqueId } from "solid-js"
import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2AppMark } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"
import "./ConnectorDestinationToggle.css"

const PROVIDER_NAMES: Record<string, string> = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  whatsapp: "WhatsApp",
  groupme: "GroupMe",
  googlemessages: "Google Messages",
}

/** Shared destination control for both the provider and private composers. */
export default function ConnectorDestinationToggle(props: {
  session: Session
  privateMode?: boolean
  threadDisabled?: boolean
  threadHint?: string
  onThread?: () => void
  onDitto?: () => void
}) {
  const t = useT()
  const cueId = createUniqueId()
  const conversationName = () =>
    props.session.title?.trim() || t(msg("This chat"))
  const threadLabel = () => {
    const provider = props.session.metadata?.provider?.trim().toLowerCase()
    const name =
      (provider && PROVIDER_NAMES[provider]) ||
      props.session.metadata?.connector?.trim()
    return name
      ? t(msg("Reply in {{provider}}"), { provider: name })
      : t(msg("Reply to chat"))
  }
  return (
    <div class="v2-connector-destination">
      <div
        class="v2-connector-mode-toggle"
        role="group"
        aria-label={t(msg("Send to"))}
        aria-describedby={cueId}
      >
        <button
          type="button"
          class="v2-connector-mode-option"
          aria-pressed={!props.privateMode}
          disabled={props.threadDisabled}
          title={props.threadDisabled ? props.threadHint : threadLabel()}
          aria-label={threadLabel()}
          onClick={(event) => {
            event.currentTarget.focus()
            props.onThread?.()
          }}
          data-testid="composer-mode-thread"
        >
          <ConnectorLogo
            logoKey={props.session.metadata?.logoKey}
            provider={props.session.metadata?.provider}
            size={18}
            aria-hidden="true"
          />
          <span class="v2-connector-mode-label">{threadLabel()}</span>
        </button>
        <button
          type="button"
          class="v2-connector-mode-option"
          aria-pressed={!!props.privateMode}
          onClick={() => props.onDitto?.()}
          data-testid="composer-mode-ditto"
          aria-label={t(msg("Ask Ditto"))}
          title={t(msg("Ask Ditto"))}
        >
          <V2AppMark size={24} />
          <span class="v2-connector-mode-label">{t(msg("Ask Ditto"))}</span>
        </button>
      </div>
      <p
        id={cueId}
        class="v2-connector-destination-cue"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-destination={props.privateMode ? "ditto" : "chat"}
      >
        <span class="v2-connector-destination-recipient">
          <span>{props.privateMode ? t(msg("Context:")) : t(msg("To:"))} </span>
          <strong title={conversationName()}>{conversationName()}</strong>
        </span>
        <span>
          {props.privateMode
            ? t(msg("Not posted to this chat."))
            : t(msg("Visible to participants in this chat."))}
        </span>
      </p>
    </div>
  )
}
