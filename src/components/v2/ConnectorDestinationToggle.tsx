import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2AppMark } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"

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
    <div
      class="v2-connector-mode-toggle"
      role="group"
      aria-label={t(msg("Send to"))}
    >
      <button
        type="button"
        class="v2-connector-mode-option"
        aria-pressed={!props.privateMode ? "true" : "false"}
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
        aria-pressed={props.privateMode ? "true" : "false"}
        onClick={() => props.onDitto?.()}
        data-testid="composer-mode-ditto"
        aria-label={t(msg("Ask Ditto privately"))}
        title={t(msg("Ask Ditto privately"))}
      >
        <V2AppMark size={24} />
        <span class="v2-connector-mode-label">
          {t(msg("Ask Ditto privately"))}
        </span>
      </button>
    </div>
  )
}
