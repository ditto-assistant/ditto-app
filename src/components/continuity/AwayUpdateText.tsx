import { Show } from "solid-js"
import { latestQueryData } from "@/lib/queryData"
import { useAwayLatestMessage } from "./awayLatestMessage"

/** The newest message of a notification channel, or nothing if unreadable. */
export function AwayUpdateText(props: { sessionId: string }) {
  const page = useAwayLatestMessage(() => props.sessionId)
  const text = () => latestQueryData(page)?.messages[0]?.text.trim()
  return (
    <Show when={text()}>
      <span class="line-clamp-2">{text()}</span>
    </Show>
  )
}
