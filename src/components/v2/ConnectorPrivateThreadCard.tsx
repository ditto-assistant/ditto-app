import type { ConnectorPrivateThread } from "@/api/connectorPrivateThreads"
import { V2AppMark } from "@/components/v2/V2Brand"
import { ChevronRight } from "@/components/v2/V2AppIcons"
import { msg, useT } from "@/i18n"

/** An owner-only entry that opens a private conversation at this position. */
export default function ConnectorPrivateThreadCard(props: {
  thread: ConnectorPrivateThread
  onOpen?: (threadID: string) => void
}) {
  const t = useT()
  const time = () => {
    const created = new Date(props.thread.createdAt)
    return Number.isNaN(created.getTime())
      ? ""
      : new Intl.DateTimeFormat(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(created)
  }
  return (
    <button
      type="button"
      class="v2-connector-private-thread-card"
      data-testid="connector-private-thread-card"
      data-thread-id={props.thread.id}
      onClick={() => props.onOpen?.(props.thread.id)}
      disabled={!props.onOpen}
      aria-label={`${t(msg("Open private thread"))}${time() ? `, ${time()}` : ""}`}
    >
      <V2AppMark size={24} />
      <span class="v2-connector-private-thread-card-copy">
        <strong>{t(msg("Private Ask"))}</strong>
        <span>{time()}</span>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  )
}
