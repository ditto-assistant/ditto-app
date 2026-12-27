import { createSignal, createUniqueId, onCleanup, Show } from "solid-js"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import type { DesktopLocalEngine } from "@/types/desktopCapabilities"
import { GAMMA_ENGINE_ID } from "./desktopGamma"
import "./LocalChatDataNotice.css"

const STORAGE_KEY = "ditto:local-chat-excerpt-engines"

function readEngines(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
    return Array.isArray(saved)
      ? saved.filter((id): id is string => typeof id === "string")
      : []
  } catch {
    return []
  }
}

/**
 * The engines that may get excerpts from this computer. Each one is a separate
 * choice, so switching engines never carries permission to a new company.
 */
export function createExcerptConsent() {
  const [engines, setEngines] = createSignal(readEngines())
  // Another window may have turned one off.
  const sync = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null)
      setEngines(readEngines())
  }
  window.addEventListener("storage", sync)
  onCleanup(() => window.removeEventListener("storage", sync))
  return {
    allowed: (engineId: string) => engines().includes(engineId),
    set(engineId: string, allow: boolean) {
      const rest = readEngines().filter((id) => id !== engineId)
      const next = allow ? [...rest, engineId] : rest
      setEngines(next)
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Kept for this window only, and off again next time.
      }
    },
  }
}

/** Says what leaves this computer with the next message, before it is sent. */
export function LocalChatDataNotice(props: {
  engine: DesktopLocalEngine
  consent: ReturnType<typeof createExcerptConsent>
}) {
  const t = useT()
  const noticeId = createUniqueId()
  const allowed = () => props.consent.allowed(props.engine.id)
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
    if (allowed())
      return props.engine.kind === "cli"
        ? t(
            msg(
              "Your message, recent chat and up to 4 named excerpts from files and chats on this computer go to {{engine}}. It can also open files on this computer by itself."
            ),
            { engine }
          )
        : t(
            msg(
              "Your message, recent chat and up to 4 named excerpts from files and chats on this computer go to {{engine}}."
            ),
            { engine }
          )
    return props.engine.kind === "cli"
      ? t(
          msg(
            "Your message and recent chat go to {{engine}}. No excerpts are added, but it can open files on this computer by itself."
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
              checked={allowed()}
              onChange={(on) => props.consent.set(props.engine.id, on)}
            />
          </label>
        </Show>
      </div>
    </Show>
  )
}
