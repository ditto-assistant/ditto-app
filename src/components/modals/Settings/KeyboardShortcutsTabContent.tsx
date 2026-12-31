import { createHotkeyRecorder } from "@/lib/hotkeys"
import { RotateCcw } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { getPlatformInfo } from "@/lib/platform"
import { FLAG_FOLD_THREADS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import {
  availableKeyboardShortcuts,
  findKeyboardShortcutConflict,
  isCompleteKeyboardShortcut,
  isKeyboardShortcutCustomized,
  KEYBOARD_SHORTCUT_DEFINITIONS,
  keyboardShortcut,
  type KeyboardShortcutAction,
  type KeyboardShortcutGroup,
  resetAllKeyboardShortcuts,
  resetKeyboardShortcut,
  setKeyboardShortcut,
  shortcutAriaLabel,
  shortcutDisplayParts,
} from "@/lib/keyboardShortcuts"
import { cn } from "@/lib/utils"

const shortcutGroups: KeyboardShortcutGroup[] = ["Navigation", "Chat"]

const shortcutCopy = {
  "show-shortcuts": [
    msg("Show shortcut reference"),
    msg("Open the quick keyboard shortcut guide."),
  ],
  "quick-search": [
    msg("Quick search"),
    msg("Find conversations, settings, and actions."),
  ],
  "search-chats": [
    msg("Search chats"),
    msg("Jump to the chat directory and search conversations."),
  ],
  "search-this-chat": [
    msg("Search this chat"),
    msg("Search the messages, media, and files in the open chat."),
  ],
  "switch-workspace": [
    msg("Switch workspace"),
    msg("Move between your personal and shared workspaces."),
  ],
  "open-settings": [
    msg("Open settings"),
    msg("Jump straight to your settings."),
  ],
  "new-chat": [msg("New chat"), msg("Start a fresh conversation.")],
  "switch-model": [
    msg("Switch model"),
    msg("Open the model picker from the composer."),
  ],
  "focus-chat-input": [
    msg("Focus chat input"),
    msg("Move focus back to the message composer."),
  ],
  "toggle-live-mode": [
    msg("Start or end live mode"),
    msg("Talk to Ditto by voice from anywhere in the app."),
  ],
} as const satisfies Record<KeyboardShortcutAction, readonly [string, string]>
const groupLabels = {
  Navigation: msg("Navigation"),
  Chat: msg("Chat"),
} satisfies Record<KeyboardShortcutGroup, string>

function ShortcutKeys(props: { binding: string; isMac: boolean }) {
  const parts = () => shortcutDisplayParts(props.binding, props.isMac)
  return (
    <span
      class="inline-flex items-center gap-1"
      aria-label={shortcutAriaLabel(props.binding, props.isMac)}
    >
      <For each={parts()}>
        {(part, index) => (
          <>
            <Show when={index() > 0}>
              <span
                class="text-[10px] text-muted-foreground"
                aria-hidden="true"
              >
                +
              </span>
            </Show>
            <kbd class="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md border border-border bg-background px-2 font-sans text-xs font-semibold text-foreground shadow-xs">
              {part}
            </kbd>
          </>
        )}
      </For>
    </span>
  )
}

const KeyboardShortcutsTabContent: Component = () => {
  const t = useT()
  const platform = getPlatformInfo()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const [editingAction, setEditingAction] =
    createSignal<KeyboardShortcutAction | null>(null)
  const [recordingError, setRecordingError] = createSignal<string | null>(null)

  const customizedCount = createMemo(
    () =>
      KEYBOARD_SHORTCUT_DEFINITIONS.filter((shortcut) =>
        isKeyboardShortcutCustomized(shortcut.id)
      ).length
  )

  const finishEditing = () => {
    setRecordingError(null)
    setEditingAction(null)
  }

  const recorder = createHotkeyRecorder({
    validate: (binding, { event }) => {
      const action = editingAction()
      if (!action) return false

      if (!isCompleteKeyboardShortcut(binding)) {
        return t(msg("Add Command, Ctrl, Alt, or Shift to the shortcut."))
      }

      const conflict = findKeyboardShortcutConflict(action, event)
      return conflict
        ? t(msg("Already used by {{label}}. Try another."), {
            label: t(shortcutCopy[conflict.id][0]),
          })
        : true
    },
    onReject: ({ reason, message }) => {
      if (reason === "validation") setRecordingError(message)
    },
    onRecord: (binding) => {
      const action = editingAction()
      if (!action) return

      setKeyboardShortcut(action, binding)
      const shortcut = KEYBOARD_SHORTCUT_DEFINITIONS.find(
        (definition) => definition.id === action
      )
      toast.success(
        t(msg("{{label}} updated"), {
          label: shortcut
            ? t(shortcutCopy[shortcut.id][0])
            : t(msg("Shortcut")),
        })
      )
      finishEditing()
    },
    onCancel: finishEditing,
    // Plain Backspace and Delete stop the recorder without firing onCancel.
    onClear: finishEditing,
  })

  const startEditing = (action: KeyboardShortcutAction) => {
    recorder.cancelRecording()
    setRecordingError(null)
    setEditingAction(action)
    recorder.startRecording()
  }

  const resetShortcut = (
    action: KeyboardShortcutAction,
    returnFocusTo?: HTMLButtonElement
  ) => {
    if (editingAction() === action) recorder.cancelRecording()
    const conflict = resetKeyboardShortcut(action)
    if (conflict) {
      toast.error(
        t(msg("Already used by {{label}}. Try another."), {
          label: t(shortcutCopy[conflict.id][0]),
        })
      )
      return
    }
    returnFocusTo?.focus()
    toast.success(t(msg("Shortcut restored to its default")))
  }

  const resetAll = () => {
    recorder.cancelRecording()
    resetAllKeyboardShortcuts()
    toast.success(t(msg("All shortcuts restored to their defaults")))
  }

  return (
    <SettingsPage>
      <SettingsIntro
        title={t(msg("Shortcut bindings"))}
        description={t(
          msg(
            "Choose the key combinations that keep Ditto close at hand. Bindings are saved on this device."
          )
        )}
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={customizedCount() === 0}
            onClick={resetAll}
          >
            <RotateCcw class="h-3.5 w-3.5" />
            {t(msg("Reset all"))}
          </Button>
        }
      />

      <div class="settings-stack">
        <For each={shortcutGroups}>
          {(group) => (
            <SettingsGroup
              title={t(groupLabels[group])}
              labelledBy={`keyboard-shortcut-group-${group}`}
            >
              <For
                each={availableKeyboardShortcuts({
                  threadsFolded: threadsFolded(),
                }).filter((shortcut) => shortcut.group === group)}
              >
                {(shortcut) => {
                  let changeButton: HTMLButtonElement | undefined
                  const isEditing = () => editingAction() === shortcut.id
                  return (
                    <div class="settings-shortcut-item">
                      <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1">
                        <div class="contents">
                          <div class="col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-2">
                            <h4 class="text-sm font-semibold text-foreground">
                              {t(shortcutCopy[shortcut.id][0])}
                            </h4>
                            <Show
                              when={isKeyboardShortcutCustomized(shortcut.id)}
                            >
                              <span class="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                                {t(msg("Custom"))}
                              </span>
                            </Show>
                          </div>
                          <p class="col-span-2 col-start-1 row-start-2 mt-0.5 text-sm leading-5 text-muted-foreground">
                            {t(shortcutCopy[shortcut.id][1])}
                          </p>
                        </div>

                        <div class="col-start-2 row-start-1 flex min-h-11 shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            class={cn(
                              "flex min-h-11 min-w-36 items-center justify-center rounded-md border px-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                              isEditing()
                                ? "border-primary bg-primary/10 text-primary ring-1 ring-primary/30"
                                : "border-border bg-muted/30 hover:bg-muted"
                            )}
                            ref={(element) => {
                              changeButton = element
                            }}
                            onClick={() => startEditing(shortcut.id)}
                            aria-label={t(
                              msg(
                                "Change {{label}} shortcut, currently {{binding}}"
                              ),
                              {
                                label: t(shortcutCopy[shortcut.id][0]),
                                binding: shortcutAriaLabel(
                                  keyboardShortcut(shortcut.id),
                                  platform.isMac
                                ),
                              }
                            )}
                            aria-describedby={
                              isEditing()
                                ? "shortcut-recording-help"
                                : undefined
                            }
                          >
                            <Show
                              when={!isEditing()}
                              fallback={
                                <span class="text-xs font-semibold">
                                  {t(msg("Press new keys…"))}
                                </span>
                              }
                            >
                              <ShortcutKeys
                                binding={keyboardShortcut(shortcut.id)}
                                isMac={platform.isMac}
                              />
                            </Show>
                          </button>
                          <Show
                            when={isKeyboardShortcutCustomized(shortcut.id)}
                          >
                            <Button
                              variant="ghost"
                              size="icon"
                              class="h-11 w-11 text-muted-foreground hover:text-foreground"
                              onClick={(event) =>
                                resetShortcut(
                                  shortcut.id,
                                  event.detail === 0 ? changeButton : undefined
                                )
                              }
                              aria-label={t(msg("Reset {{label}} shortcut"), {
                                label: t(shortcutCopy[shortcut.id][0]),
                              })}
                              title={t(msg("Reset to default"))}
                            >
                              <RotateCcw class="h-4 w-4" />
                            </Button>
                          </Show>
                        </div>
                      </div>

                      <Show when={isEditing()}>
                        <div
                          id="shortcut-recording-help"
                          class="mt-3 rounded-md bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground"
                          role="status"
                          aria-live="polite"
                        >
                          <Show
                            when={recordingError()}
                            fallback={t(
                              msg(
                                "Hold at least one modifier, then press a key. Press Escape to cancel."
                              )
                            )}
                          >
                            {(error) => (
                              <span class="font-medium text-destructive">
                                {error()}
                              </span>
                            )}
                          </Show>
                        </div>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </SettingsGroup>
          )}
        </For>
      </div>

      <p class="px-1 text-xs leading-5 text-muted-foreground">
        {t(
          msg(
            "App shortcuts work with desktop and hardware keyboards. Some combinations may remain reserved by your browser or operating system."
          )
        )}
      </p>
    </SettingsPage>
  )
}

export default KeyboardShortcutsTabContent
