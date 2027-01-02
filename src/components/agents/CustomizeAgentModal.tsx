import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  onCleanup,
  Show,
} from "solid-js"
import { Shirt } from "lucide-solid"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import { toast } from "@/lib/toast"
import { msg, T, useT } from "@/i18n"
import { useUpdateChatAgent } from "@/hooks/useChatAgents"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  hasCustomMainAgentName,
  mainAgentDisplayName,
} from "@/lib/mainAgentIdentity"
import { storedPaperLook } from "@/components/shell/storedPaperLook"
import PixelAvatar, {
  type PixelColor,
  pixelLookFor,
  type PixelShape,
  storedPixelLook,
} from "@/components/shell/PixelAvatar"
import {
  nextOutfit,
  type PixelProp,
} from "@/components/shell/pixelAvatarCustomization"
import { PixelAvatarPicker } from "./PixelAvatarPicker"
import {
  closeCustomizeAgentModal,
  customizeAgentTarget,
} from "./customizeAgentModalState"
import { agentNameTooLong, MAX_AGENT_NAME_LENGTH } from "@/lib/agentNameLimit"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  AGENT_DELETED_UNSAVED,
  COPY_BEFORE_CLOSING,
  deletedChatFromError,
} from "@/lib/deletedChats"
import { useThreads } from "@/hooks/useThreads"
import "./CustomizeAgentModal.css"

/**
 * Focused avatar & name customizer modal for any Ditto agent, including Main
 * Ditto. Modeled after a clean centered bot customizer: large live Pixel
 * preview, name field, pickable Pixel shapes rendered in the selected color,
 * circular color swatches, and Cancel / Save actions.
 */
const RESERVED_MAIN_PLACEHOLDERS = new Set(["Main Agent", "New Chat"])

function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

export function CustomizeAgentModal() {
  const t = useT()
  const updateAgent = useUpdateChatAgent({ notify: false })
  const threads = useThreads()
  const { requestConfirmation } = useConfirmationDialog()

  const target = () => customizeAgentTarget()
  const isOpen = () => target() !== null
  const failure = createDialogFailure(target)
  const isMain = () => target()?.agent.kind === "main"
  const isPixelAgent = () => {
    const agent = target()?.agent
    if (!agent) return false
    const logoKey = agent.metadata.logoKey
    return !(typeof logoKey === "string" && logoKey.length > 0)
  }

  const [name, setName] = createSignal("")
  const nameErrorId = createUniqueId()
  const outfitStatusId = createUniqueId()
  const [nameInvalid, setNameInvalid] = createSignal(false)
  const [initialName, setInitialName] = createSignal("")
  const [pickedColor, setColor] = createSignal<PixelColor | undefined>(
    undefined
  )
  const [pickedShape, setShape] = createSignal<PixelShape | undefined>(
    undefined
  )
  // Every outfit the button has put on, the current one last.
  const [triedOutfits, setTriedOutfits] = createSignal<PixelProp[]>([])
  const [saving, setSaving] = createSignal(false)

  let asking = false
  let lastControl: HTMLElement | undefined
  // Where focus goes when the question closes and this window shows again.
  let returnTo: HTMLElement | undefined
  // An account change closes the dialog at once. Registered before the Dialog's
  // own reset handler, which closes through the same path as Escape.
  let accountChanged = false
  onCleanup(
    onNotificationScopeReset(() => {
      accountChanged = true
    })
  )

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameInputRef: HTMLInputElement | undefined

  // Seed state whenever a new target opens.
  createEffect(
    () => target(),
    (current) => {
      if (!current) return
      accountChanged = false
      lastControl = returnTo = undefined
      const { agent, focusField } = current
      const main = agent.kind === "main"
      const seedName = main
        ? hasCustomMainAgentName(agent.name)
          ? mainAgentDisplayName(agent.name)
          : ""
        : agent.name
      setNameInvalid(false)
      setName(seedName)
      setInitialName(main ? seedName || "Main Ditto" : seedName.trim())
      setColor(undefined)
      setShape(undefined)
      setTriedOutfits([])
      setSaving(false)

      if (focusField === "name") {
        queueMicrotask(() => {
          nameInputRef?.focus()
          nameInputRef?.select()
        })
      }
    }
  )

  // Clearing Main Ditto's name resets it back to the default "Main Ditto"
  // identity (displayed as "Ditto" across the sidebar, rail, and composer).
  const nextName = () => {
    const trimmed = name().trim()
    return isMain() ? trimmed || "Main Ditto" : trimmed
  }
  const nameChanged = () => nextName() !== initialName()
  // Legacy names over the limit must not block avatar-only updates.
  const nameTooLong = () => nameChanged() && agentNameTooLong(name())
  const nameError = () => nameInvalid() || nameTooLong()
  // A rename can change automatic role colors and shapes. Derive the look
  // a name-only save would produce, then overlay just the user's picks.
  const defaultLook = createMemo(() => {
    const agent = target()?.agent
    if (!agent) return undefined
    return pixelLookFor({
      id: agent.id,
      kind: agent.kind,
      name: name(),
      description:
        typeof agent.metadata.description === "string"
          ? agent.metadata.description
          : "",
      paperLook: storedPaperLook(agent.metadata.avatar),
      pixelLook: storedPixelLook(agent.metadata.avatar),
    })
  })
  const color = () => pickedColor() ?? defaultLook()?.color ?? "tide"
  const shape = () => pickedShape() ?? defaultLook()?.shape ?? "round"
  const bodyChanged = () =>
    isPixelAgent() &&
    (color() !== defaultLook()?.color || shape() !== defaultLook()?.shape)
  const pickedOutfit = () => triedOutfits().at(-1)
  const wornOutfit = () => pickedOutfit() ?? defaultLook()?.prop ?? "none"
  const outfitLabels: Record<PixelProp, () => string> = {
    none: () => t(msg("No accessories")),
    headset: () => t(msg("Headset with microphone")),
    readers: () => t(msg("Reading glasses")),
    beret: () => t(msg("Beret")),
    cansmax: () => t(msg("Over-ear headphones")),
    bowtie: () => t(msg("Bow tie")),
    scholar: () => t(msg("Graduation cap")),
    tie: () => t(msg("Necktie")),
    hoodie: () => t(msg("Hoodie")),
    toque: () => t(msg("Chef’s hat")),
    hardhat: () => t(msg("Hard hat")),
  }
  const outfitChanged = () =>
    isPixelAgent() && wornOutfit() !== defaultLook()?.prop
  const avatarChanged = () => bodyChanged() || outfitChanged()
  const hasChanges = () => nameChanged() || avatarChanged()
  // Main Ditto never wears anything.
  const canChangeClothes = () => isPixelAgent() && !isMain()
  const changeClothes = () => {
    const tried = triedOutfits()
    const worn = tried.length ? tried : [wornOutfit()]
    const next = nextOutfit(worn)
    setTriedOutfits(worn.includes(next) ? [next] : [...worn, next])
  }

  // Save stays disabled until something actually changed, and (for regular
  // agents) while the name is empty, matching the Edit agent dialog.
  const canSave = createMemo(() => {
    if (saving() || !target() || nameTooLong()) return false
    if (!isMain() && name().trim().length === 0) return false
    return hasChanges()
  })

  /** Escape, a press outside and Cancel: asks before dropping changes. */
  const requestClose = async (): Promise<void> => {
    if (saving() || asking) return
    const current = target()
    if (!accountChanged && hasChanges()) {
      asking = true
      returnTo = lastControl
      try {
        const confirmed = await requestConfirmation({
          drawerPriority: true,
          title: t(msg("Discard unsaved changes?")),
          content: t(
            isMain()
              ? msg("Your unsaved changes to this Ditto will be discarded.")
              : msg("Your unsaved changes to this agent will be discarded.")
          ),
          confirmLabel: t(msg("Discard changes")),
          cancelLabel: t(msg("Keep editing")),
          variant: "destructive",
        })
        if (!confirmed || target() !== current) return
      } finally {
        asking = false
      }
    }
    closeCustomizeAgentModal()
  }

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
      setNameInvalid(true)
      flush()
      nameInputRef?.focus()
      return
    }
    // Only send fields the user actually edited so concurrent updates to
    // untouched fields on another surface are never overwritten.
    const sendName = nameChanged()
    const avatar = {
      ...(bodyChanged() ? { color: color(), shape: shape() } : {}),
      ...(outfitChanged() ? { outfit: wornOutfit() } : {}),
    }
    const sendAvatar = avatarChanged()

    // Preserve the target agent's own graph scope explicitly: an empty kgId
    // means the personal graph, never "inherit whichever Space is active".
    const kg = agent.kgId || undefined

    const failed = failure.begin()
    setSaving(true)
    // Commit the pending state before the async mutation starts a transition.
    flush()
    try {
      // @tanstack/solid-query v6: mutate() returns Promise<ChatAgent> directly.
      await updateAgent.mutate({
        agentId: agent.id,
        kg,
        input: {
          ...(sendName ? { name: nextName() } : {}),
          ...(sendAvatar ? { avatar } : {}),
        },
      })
      toast.success(
        isMain() ? t(msg("Ditto updated")) : t(msg("Agent updated"))
      )
      closeCustomizeAgentModal()
    } catch (error) {
      const deleted = deletedChatFromError(error)
      if (deleted)
        threads.dropDeletedChat(agent.mainThreadId || agent.id, deleted, {
          kgID: agent.kgId || "",
        })
      failed(
        error,
        deleted
          ? {
              operation: t(AGENT_DELETED_UNSAVED),
              message: t(COPY_BEFORE_CLOSING),
            }
          : { operation: t(msg("Failed to update agent")) }
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={isOpen()}
      onOpenChange={(open) => {
        if (!open) void requestClose()
      }}
    >
      <DialogContent
        hideCloseButton
        class="customize-agent-modal portal-scope"
        data-testid="customize-agent-modal"
        data-modal-z-index="135"
        onOpenAutoFocus={(event) => {
          const control = returnTo
          // On touch screens, focusing the name opens the keyboard.
          if (
            !control?.isConnected ||
            window.matchMedia("(pointer: coarse)").matches
          )
            return
          // Focus now: the drawer may still be sliding in from above, and the
          // shared restore helper gives up on a control that is offscreen.
          // This can run twice for one opening, so leave focus already here.
          event.preventDefault()
          if (!control.closest("form")?.contains(document.activeElement))
            control.focus({ preventScroll: true })
        }}
      >
        <form
          class="customize-agent-modal__form"
          onSubmit={(e) => void handleSave(e)}
          onFocusIn={(event) => {
            if (event.target instanceof HTMLElement) lastControl = event.target
          }}
        >
          <DialogTitle class="customize-agent-modal__title">
            {heading()}
            <Show when={target()?.displayName}>
              {(label) => (
                <span class="block text-sm font-normal [overflow-wrap:anywhere]">
                  {label()}
                </span>
              )}
            </Show>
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
                  // A color or shape edit leaves the stored Paper accessories intact.
                  paperLook={storedPaperLook(current().agent.metadata.avatar)}
                  pixelLook={{
                    color: color(),
                    shape: shape(),
                    outfit:
                      pickedOutfit() ??
                      storedPixelLook(current().agent.metadata.avatar)?.outfit,
                  }}
                  still
                />
                <Show when={canChangeClothes()}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving()}
                    data-testid="customize-agent-new-clothes"
                    aria-describedby={outfitStatusId}
                    onKeyDown={preventRepeatedEnter}
                    onClick={changeClothes}
                  >
                    <Shirt class="size-4" aria-hidden="true" />
                    <T>New clothes</T>
                  </Button>
                  <span id={outfitStatusId} role="status" class="sr-only">
                    {outfitLabels[wornOutfit()]()}
                  </span>
                </Show>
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
            readonly={saving()}
            aria-invalid={nameError() ? "true" : undefined}
            aria-describedby={nameError() ? nameErrorId : undefined}
            onInput={(event) => {
              const value = event.currentTarget.value
              setName(value)
              if (!RESERVED_MAIN_PLACEHOLDERS.has(value.trim())) {
                setNameInvalid(false)
              }
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.isComposing) return
              // Modified or repeated Enter can trigger the form's implicit submit.
              if (
                event.repeat ||
                isComposingKey(event) ||
                event.shiftKey ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey
              ) {
                event.preventDefault()
              }
            }}
          />

          <Show when={nameError()}>
            <p id={nameErrorId} role="alert" class="text-xs text-destructive">
              {nameTooLong()
                ? t(msg("Use {{max}} characters or fewer."), {
                    max: MAX_AGENT_NAME_LENGTH,
                  })
                : t(msg("Please choose a different name for Ditto"))}
            </p>
          </Show>

          <Show when={isPixelAgent()}>
            <PixelAvatarPicker
              showPreview={false}
              color={color()}
              shape={shape()}
              onColorChange={(next) => {
                if (next !== color()) setColor(next)
              }}
              onShapeChange={(next) => {
                if (next !== shape()) setShape(next)
              }}
              disabled={saving()}
            />
          </Show>

          <DialogFailure failure={failure.current()} class="w-full" />

          <div class="customize-agent-modal__footer">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving()}
              data-testid="customize-agent-cancel"
              onKeyDown={preventRepeatedEnter}
              onClick={() => void requestClose()}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!canSave()}
              data-testid="customize-agent-save"
              onKeyDown={preventRepeatedEnter}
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
