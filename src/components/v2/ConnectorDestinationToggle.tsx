import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2Glyph } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"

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
  return (
    <div
      class="v2-connector-mode-toggle"
      role="group"
      aria-label={t(msg("Send to"))}
    >
      <button
        type="button"
        class="v2-connector-mode-option"
        aria-pressed={!props.privateMode}
        disabled={props.threadDisabled}
        title={props.threadDisabled ? props.threadHint : t(msg("Thread"))}
        aria-label={t(msg("Thread"))}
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
      </button>
      <button
        type="button"
        class="v2-connector-mode-option"
        aria-pressed={!!props.privateMode}
        onClick={() => props.onDitto?.()}
        data-testid="composer-mode-ditto"
        aria-label={t(msg("Ask Ditto privately"))}
        title={t(msg("Ask Ditto privately"))}
      >
        <V2Glyph size={24} />
      </button>
    </div>
  )
}
