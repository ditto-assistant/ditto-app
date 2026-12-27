import { Show } from "solid-js"
import { msg, useT } from "@/i18n"
import type { DesktopLocalEngine } from "@/types/desktopCapabilities"
import { GAMMA_ENGINE_ID } from "./desktopGamma"
import "./LocalChatDataNotice.css"

/** Says what leaves this computer with the next message, before it is sent. */
export function LocalChatDataNotice(props: {
  engine: DesktopLocalEngine
  /** Whether the main process may add excerpts for this engine. */
  allowed: boolean
}) {
  const t = useT()
  // The Router keeps its own memory for a hotkey and never gets excerpts.
  const canInclude = () => props.engine.id !== GAMMA_ENGINE_ID
  const text = () => {
    const engine = props.engine.label
    if (!canInclude())
      return t(
        msg(
          "Your message and recent chat go to {{engine}}, which keeps its own memory of this chat. Files on this computer, and earlier replies that used them, are not included."
        ),
        { engine }
      )
    if (props.engine.kind === "cli")
      return props.allowed
        ? t(
            msg(
              "Your message, this chat's {{engine}} history and up to 4 excerpts from files, chats and saved memories on this computer go to the provider {{engine}} uses. {{engine}} can also open and edit files by itself."
            ),
            { engine }
          )
        : t(
            msg(
              "Your message and the {{engine}} turns of this chat that were sent without excerpts go to the provider {{engine}} uses. No excerpts are added, but {{engine}} can open and edit files on this computer by itself."
            ),
            { engine }
          )
    return props.allowed
      ? t(
          msg(
            "Your message, recent chat and up to 4 excerpts from files, chats and saved memories on this computer go to {{engine}}."
          ),
          { engine }
        )
      : t(
          msg(
            "Your message and recent chat go to {{engine}}. Files on this computer, and earlier replies that used them, are not included."
          ),
          { engine }
        )
  }
  return (
    <Show when={!props.engine.onDevice}>
      <p
        id="local-chat-data-notice"
        class="local-chat-data-notice px-3 text-xs text-muted-foreground"
        data-testid="local-chat-data-notice"
      >
        {text()}
      </p>
    </Show>
  )
}
