import { createSignal, Show } from "solid-js"
import type { LocalStatus } from "./local-chat-model"
import { bridge, refreshChannel } from "./local-chat-state"

export function MessagesPermissions(props: { status?: LocalStatus }) {
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal("")
  async function change(kind: "read" | "send", enabled: boolean) {
    const api = bridge()
    if (!api?.setMessagesPermission || pending()) return
    setPending(true)
    setError("")
    try {
      if (!(await api.setMessagesPermission(kind, enabled))) return
      await refreshChannel("imessage")
      if (kind === "read" && enabled && !props.status?.connected)
        await api.messagesSettings()
    } catch {
      setError("Check Messages permissions in Ditto and macOS System Settings.")
    } finally {
      setPending(false)
    }
  }
  const reading = () => props.status?.messagesRead === true
  const sending = () => reading() && props.status?.readOnly === false
  return (
    <details class="messages-permissions" open={!props.status?.connected}>
      <summary>Messages permissions on this Mac</summary>
      <label>
        <span>
          Read texts
          <small>
            Read chat history in Messages. Turning this off also disables
            sending.
          </small>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Read texts"
          checked={reading()}
          disabled={pending() || !props.status}
          onChange={(event) => {
            event.currentTarget.checked = reading()
            void change("read", !reading())
          }}
        />
      </label>
      <label>
        <span>
          Send texts as you
          <small>
            Send from Messages in existing one-to-one iMessage chats.
          </small>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Send texts as you"
          checked={sending()}
          disabled={pending() || (!props.status?.connected && !sending())}
          onChange={(event) => {
            event.currentTarget.checked = sending()
            void change("send", !sending())
          }}
        />
      </label>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
    </details>
  )
}
