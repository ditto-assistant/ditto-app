import { createUniqueId, Show } from "solid-js"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import type { DesktopLocalEngine } from "@/types/desktopCapabilities"
import { GAMMA_ENGINE_ID } from "./desktopGamma"
import "./LocalChatDataNotice.css"

/** Says what leaves this computer with the next message, before it is sent. */
export function LocalChatDataNotice(props: {
  engine: DesktopLocalEngine
  /** Whether the main process may add excerpts for this engine. */
  allowed: boolean
  onChange: (allow: boolean) => void
}) {
  const t = useT()
  const noticeId = createUniqueId()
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
              "Your message and this chat's {{engine}} history go to the provider {{engine}} uses. No excerpts are added, but {{engine}} can open and edit files on this computer by itself."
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
      <div
        class="local-chat-data-notice flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 text-xs text-muted-foreground"
        data-testid="local-chat-data-notice"
      >
        <p id={noticeId} class="m-0 min-w-0 flex-1 basis-64">
          {text()}
        </p>
        <Show when={canInclude()}>
          <label class="flex min-h-11 items-center gap-2">
            <span>
              <T>Include excerpts</T>
            </span>
            <Switch
              aria-label={t(msg("Include excerpts"))}
              aria-describedby={noticeId}
              checked={props.allowed}
              onChange={(on) => props.onChange(on)}
            />
          </label>
        </Show>
      </div>
    </Show>
  )
}
