import { createSignal, Show } from "solid-js"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"

export function V2GroupMeAvatar(props: {
  source?: string
  title: string
  size?: number
  enabled?: boolean
}) {
  const [failedSource, setFailedSource] = createSignal("")
  const source = useConnectorAvatar(() =>
    props.enabled === false ? undefined : props.source
  )
  return (
    <span
      data-testid="groupme-conversation-avatar"
      class="inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-muted-foreground"
      style={{
        width: `${props.size ?? 24}px`,
        height: `${props.size ?? 24}px`,
      }}
      aria-hidden="true"
    >
      <Show
        when={source() && source() !== failedSource()}
        fallback={
          <span>{props.title.trim().slice(0, 1).toUpperCase() || "G"}</span>
        }
      >
        <img
          src={source()!}
          alt=""
          class="h-full w-full object-cover"
          onError={(event) => setFailedSource(event.currentTarget.src)}
        />
      </Show>
    </span>
  )
}
