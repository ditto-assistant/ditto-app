import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import { msg, T, useT } from "@/i18n"
import { useUpdateChatAgent } from "@/hooks/useChatAgents"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import {
  hasCustomMainAgentName,
  mainAgentDisplayName,
} from "@/lib/mainAgentIdentity"
import {
  type AgentMemorySettings,
  agentMemorySettingsEqual,
  DEFAULT_AGENT_MEMORY_SETTINGS,
  readChatAppRecallPreference,
  readMemoryRecallPreference,
  resolveAgentMemorySettings,
} from "@/lib/memorySourcePreferences"
import { queryData } from "@/lib/queryData"
import { storedPaperLook } from "@/components/shell/PaperAvatar"
import PixelAvatar, {
  type PixelColor,
  pixelLookFor,
  type PixelShape,
  storedPixelLook,
} from "@/components/shell/PixelAvatar"
import {
  AgentMemorySettingsFields,
  type ConnectedChatAppOption,
} from "./AgentMemorySettingsFields"
import { PixelAvatarPicker } from "./PixelAvatarPicker"
import {
  closeCustomizeAgentModal,
  customizeAgentTarget,
} from "./customizeAgentModalState"
import "./CustomizeAgentModal.css"

/**
 * Focused avatar & name customizer modal for any Ditto agent, including Main
 * Ditto. Modeled after a clean centered bot customizer: large live Pixel
 * preview, name field, pickable Pixel shapes rendered in the selected color,
 * circular color swatches, and Cancel / Save actions.
 */
const RESERVED_MAIN_PLACEHOLDERS = new Set(["Main Agent", "New Chat"])

export function CustomizeAgentModal() {
  const t = useT()
  const updateAgent = useUpdateChatAgent()
  const connections = useConnectorConnections()

  const chatApps = createMemo<ConnectedChatAppOption[]>(() => {
    const seen = new Set<string>()
    const out: ConnectedChatAppOption[] = []
    for (const connection of queryData(connections) ?? []) {
      if (connection.status !== "active") continue
      const provider = connection.provider.trim().toLowerCase()
      if (!provider || seen.has(provider)) continue
      seen.add(provider)
      out.push({
        provider,
        label:
          connection.name ||
          provider.charAt(0).toUpperCase() + provider.slice(1),
        logoKey: connection.logoKey || provider,
      })
    }
    return out
  })

  const target = () => customizeAgentTarget()
  const isOpen = () => target() !== null
  const isMain = () => target()?.agent.kind === "main"
  const isPixelAgent = () => {
    const agent = target()?.agent
    if (!agent) return false
    const logoKey = agent.metadata.logoKey
    return !(typeof logoKey === "string" && logoKey.length > 0)
  }

  const [name, setName] = createSignal("")
  const [initialName, setInitialName] = createSignal("")
  const [color, setColor] = createSignal<PixelColor>("tide")
  const [shape, setShape] = createSignal<PixelShape>("round")
  const [initialColor, setInitialColor] = createSignal<PixelColor>("tide")
  const [initialShape, setInitialShape] = createSignal<PixelShape>("round")
  const [memorySettings, setMemorySettings] = createSignal<AgentMemorySettings>(
    DEFAULT_AGENT_MEMORY_SETTINGS
  )
  const [initialMemorySettings, setInitialMemorySettings] =
    createSignal<AgentMemorySettings>(DEFAULT_AGENT_MEMORY_SETTINGS)
  const [saving, setSaving] = createSignal(false)

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameInputRef: HTMLInputElement | undefined

  // Seed state whenever a new target opens.
  createEffect(
    () => target(),
    (current) => {
      if (!current) return
      const { agent, focusField } = current
      const main = agent.kind === "main"
      const seedName = main
        ? hasCustomMainAgentName(agent.name)
          ? mainAgentDisplayName(agent.name)
          : ""
        : agent.name
      setName(seedName)
      setInitialName(main ? seedName || "Main Ditto" : seedName.trim())
      const look = pixelLookFor({
        id: agent.id,
        kind: agent.kind,
        name: agent.name,
        description:
          typeof agent.metadata.description === "string"
            ? agent.metadata.description
            : "",
        paperLook: storedPaperLook(agent.metadata.avatar),
        pixelLook: storedPixelLook(agent.metadata.avatar),
      })
      setColor(look.color)
      setShape(look.shape)
      setInitialColor(look.color)
      setInitialShape(look.shape)
      const seedMemory = resolveAgentMemorySettings(agent.metadata, {
        automaticRecall: readMemoryRecallPreference(),
        chatAppRecall: readChatAppRecallPreference(),
      })
      setMemorySettings(seedMemory)
      setInitialMemorySettings(seedMemory)
      setSaving(false)

      if (focusField === "name") {
        queueMicrotask(() => {
          nameInputRef?.focus()
          nameInputRef?.select()
        })
      }
    }
  )

  const canSave = createMemo(() => {
    if (saving() || !target()) return false
    if (isMain()) return true
    return name().trim().length > 0
  })

  const heading = () => {
    const current = target()
    if (!current) return ""
    if (current.focusField === "name" && !isPixelAgent()) {
      return t(msg("Rename agent"))
    }
    return isMain() ? t(msg("Customize Ditto")) : t(msg("Customize agent"))
  }

  const handleSave = async (event?: Event): Promise<void> => {
    event?.preventDefault()
    const current = target()
    if (!current || !canSave()) return

    const { agent } = current
    const trimmed = name().trim()
    if (agent.kind === "main" && RESERVED_MAIN_PLACEHOLDERS.has(trimmed)) {
      toast.error(t(msg("Please choose a different name for Ditto")))
      return
    }
    // Clearing Main Ditto's name resets it back to the default "Main Ditto"
    // identity (displayed as "Ditto" across the sidebar, rail, and composer).
    const nextName = agent.kind === "main" ? trimmed || "Main Ditto" : trimmed
    const nameChanged = nextName !== initialName()
    const avatarChanged =
      isPixelAgent() &&
      (color() !== initialColor() || shape() !== initialShape())
    const memoryChanged = !agentMemorySettingsEqual(
      memorySettings(),
      initialMemorySettings()
    )

    // Only send fields the user actually edited so concurrent updates to
    // untouched fields on another surface are never overwritten.
    if (!nameChanged && !avatarChanged && !memoryChanged) {
      closeCustomizeAgentModal()
      return
    }

    // Preserve the target agent's own graph scope explicitly: an empty kgId
    // means the personal graph, never "inherit whichever Space is active".
    const kg = agent.kgId || undefined

    setSaving(true)
    try {
      // @tanstack/solid-query v6: mutate() returns Promise<ChatAgent> directly.
      await updateAgent.mutate({
        agentId: agent.id,
        kg,
        input: {
          ...(nameChanged ? { name: nextName } : {}),
          ...(avatarChanged
            ? { avatar: { color: color(), shape: shape() } }
            : {}),
          ...(memoryChanged ? { memory: memorySettings() } : {}),
        },
      })
      toast.success(
        isMain() ? t(msg("Ditto updated")) : t(msg("Agent updated"))
      )
      closeCustomizeAgentModal()
    } catch {
      // useUpdateChatAgent's onError already toasts the failure.
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={isOpen()}
      onOpenChange={(open) => {
        if (!open && !saving()) closeCustomizeAgentModal()
      }}
    >
      <DialogContent
        hideCloseButton
        class="customize-agent-modal portal-scope"
        data-testid="customize-agent-modal"
        data-modal-z-index="135"
      >
        <form
          class="customize-agent-modal__form"
          onSubmit={(e) => void handleSave(e)}
        >
          <DialogTitle class="customize-agent-modal__title">
            {heading()}
          </DialogTitle>

          <Show when={isPixelAgent() && target()}>
            {(current) => (
              <div
                class="customize-agent-modal__preview"
                data-testid="customize-agent-preview"
              >
                <PixelAvatar
                  id={current().agent.id}
                  kind={current().agent.kind}
                  name={name()}
                  description={
                    typeof current().agent.metadata.description === "string"
                      ? String(current().agent.metadata.description)
                      : ""
                  }
                  size={88}
                  pixelLook={{ color: color(), shape: shape() }}
                />
              </div>
            )}
          </Show>

          <input
            ref={nameInputRef}
            type="text"
            class="customize-agent-modal__name-input"
            data-testid="customize-agent-name-input"
            aria-label={isMain() ? t(msg("Ditto name")) : t(msg("Agent name"))}
            placeholder={
              isMain()
                ? t(msg("Ditto (or give yours a name)"))
                : t(msg("Name your agent"))
            }
            value={name()}
            disabled={saving()}
            maxlength={120}
            onInput={(event) => setName(event.currentTarget.value)}
          />

          <Show when={isPixelAgent()}>
            <PixelAvatarPicker
              showPreview={false}
              color={color()}
              shape={shape()}
              onColorChange={setColor}
              onShapeChange={setShape}
              disabled={saving()}
            />
          </Show>

          <AgentMemorySettingsFields
            idPrefix="customize-agent"
            compact
            value={memorySettings}
            onChange={setMemorySettings}
            chatApps={chatApps}
            chatAppsPending={() =>
              connections.isPending && queryData(connections) === undefined
            }
            disabled={saving}
          />

          <div class="customize-agent-modal__footer">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving()}
              data-testid="customize-agent-cancel"
              onClick={closeCustomizeAgentModal}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!canSave()}
              data-testid="customize-agent-save"
            >
              <Show when={saving()} fallback={<T>Save</T>}>
                <T>Saving…</T>
              </Show>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
