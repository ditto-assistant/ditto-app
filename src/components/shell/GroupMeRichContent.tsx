import { Show } from "solid-js"
import type { ConnectorAttachment } from "@/api/connectors"
import type { GroupMeRichReference } from "@/api/groupme"
import { msg, useT } from "@/i18n"
import { BrandIcon } from "./Brand"

export function groupMeRichReference(
  attachment: ConnectorAttachment
): GroupMeRichReference | null {
  const kind = attachment.type
  if (
    (kind !== "poll" && kind !== "event" && kind !== "album") ||
    !attachment.sourceId?.trim()
  )
    return null
  return { kind, id: attachment.sourceId.trim(), title: attachment.name }
}

/** A provider-backed reference opens the exact resource, never a guessed external URL. */
export default function GroupMeRichContent(props: {
  attachment: ConnectorAttachment
  onOpen?: (reference: GroupMeRichReference) => void
}) {
  const t = useT()
  const reference = () => groupMeRichReference(props.attachment)
  const label = () =>
    props.attachment.type === "poll"
      ? t(msg("Poll"))
      : props.attachment.type === "event"
        ? t(msg("Event"))
        : props.attachment.type === "album"
          ? t(msg("Album"))
          : t(msg("GroupMe attachment"))
  return (
    <Show
      when={props.onOpen && reference()}
      fallback={
        <p class="px-3 py-2 text-sm text-muted-foreground">
          {props.attachment.name ||
            t(msg("This GroupMe attachment is unavailable."))}
        </p>
      }
    >
      {(ref) => (
        <button
          type="button"
          class="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => props.onOpen?.(ref())}
          aria-label={`${t(msg("Open"))} ${label()}: ${props.attachment.name || label()}`}
        >
          <BrandIcon
            name={
              props.attachment.type === "event"
                ? "calendar"
                : props.attachment.type === "album"
                  ? "image"
                  : "sliders"
            }
            size={20}
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            <span class="block text-xs text-muted-foreground">{label()}</span>
            <span class="block text-sm font-semibold break-words [overflow-wrap:anywhere]">
              {props.attachment.name || label()}
            </span>
          </span>
          <BrandIcon name="forward" size={16} aria-hidden="true" />
        </button>
      )}
    </Show>
  )
}
