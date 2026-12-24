import { type Component, createMemo, For, Show } from "solid-js"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  type ConnectorPlatform,
  parseTranscript,
  speakerAccent,
  speakerInitials,
  type TranscriptMessage,
} from "@/lib/connectorTranscript"
import "./ConnectorTranscript.css"

interface ConnectorTranscriptProps {
  /** Raw transcript blob from the connector memory's assistant side. */
  content?: string
  /** Already-decoded imports must not parse colons in message prose as names. */
  messages?: readonly TranscriptMessage[]
  platform: ConnectorPlatform
  /** Channel/chat label from the memory header, e.g. "#frontend". */
  channel?: string
  /**
   * The reading user's display name. When a transcript line matches it, that
   * bubble renders as outgoing (right-aligned) the way it did on the source
   * platform. Absent or unmatched simply means every bubble is incoming, which
   * is the correct read for a channel you only observe.
   */
  ownerName?: string
}

const PLATFORM_LABEL: Record<ConnectorPlatform, string> = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  whatsapp: "WhatsApp",
  groupme: "GroupMe",
  googlemessages: "Google Messages",
  unknown: "Chat",
}

function isOwn(message: TranscriptMessage, ownerName?: string): boolean {
  const owner = ownerName?.trim().toLowerCase()
  if (!owner || !message.speaker) return false
  const speaker = message.speaker.trim().toLowerCase()
  if (speaker === owner) return true
  // "Jordan" should match "Jordan Avery" — connectors record whatever display
  // name the platform had, which is often shorter or longer than the profile.
  const [ownerFirst] = owner.split(/\s+/)
  const [speakerFirst] = speaker.split(/\s+/)
  return (
    ownerFirst.length > 2 &&
    ownerFirst === speakerFirst &&
    (owner.startsWith(speaker) || speaker.startsWith(owner))
  )
}

/**
 * Renders an ingested Slack/Telegram/Discord conversation as discrete message
 * bubbles themed to the source platform, rather than as one markdown blob.
 *
 * Consecutive messages from the same speaker are grouped — the repeated name
 * and avatar are suppressed and the gap tightens — because that is what makes
 * a transcript read as a conversation instead of a log.
 */
const ConnectorTranscript: Component<ConnectorTranscriptProps> = (props) => {
  const messages = createMemo(
    () => props.messages ?? parseTranscript(props.content, props.platform)
  )

  return (
    <Show
      when={messages().length > 0}
      fallback={
        <Show when={!props.messages}>
          <MarkdownRenderer>{props.content}</MarkdownRenderer>
        </Show>
      }
    >
      <div
        class="connector-transcript"
        data-platform={props.platform}
        role="log"
        aria-label={`${PLATFORM_LABEL[props.platform]} conversation${
          props.channel ? ` in ${props.channel}` : ""
        }`}
      >
        <For each={messages()}>
          {(message) => {
            const own = isOwn(message, props.ownerName)
            return (
              <div
                class={[
                  "connector-message",
                  {
                    "is-own": own,
                    "is-continuation": message.continuation,
                    "is-unattributed": !message.speaker,
                  },
                ]}
              >
                <Show when={message.speaker && !message.continuation && !own}>
                  <div
                    class="connector-avatar"
                    data-accent={speakerAccent(message.speaker)}
                    aria-hidden="true"
                  >
                    {speakerInitials(message.speaker)}
                  </div>
                </Show>
                <div class="connector-bubble-column">
                  <Show when={message.speaker && !message.continuation && !own}>
                    <span
                      class="connector-speaker"
                      data-accent={speakerAccent(message.speaker)}
                    >
                      {message.speaker}
                    </span>
                  </Show>
                  <div class="connector-bubble">
                    {/* Screen readers get the attribution even when the visual
                        grouping suppresses the repeated name. */}
                    <Show when={message.speaker}>
                      <span class="sr-only">{message.speaker}: </span>
                    </Show>
                    <MarkdownRenderer>{message.text}</MarkdownRenderer>
                  </div>
                </div>
              </div>
            )
          }}
        </For>
      </div>
    </Show>
  )
}

export default ConnectorTranscript
