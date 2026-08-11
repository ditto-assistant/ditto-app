import { createHotkeyRecorder } from "@tanstack/solid-hotkeys"
import { Command, Keyboard, RotateCcw } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { getPlatformInfo } from "@/lib/platform"
import {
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
  const platform = getPlatformInfo()
  const [editingAction, setEditingAction] =
    createSignal<KeyboardShortcutAction | null>(null)
  const [recordingError, setRecordingError] = createSignal<string | null>(null)

  const customizedCount = createMemo(
    () =>
      KEYBOARD_SHORTCUT_DEFINITIONS.filter((shortcut) =>
        isKeyboardShortcutCustomized(shortcut.id)
      ).length
  )

  const recorder = createHotkeyRecorder({
    onRecord: (binding) => {
      const action = editingAction()
      if (!action) return

      if (!binding || !isCompleteKeyboardShortcut(binding)) {
        setRecordingError("Add Command, Ctrl, Alt, or Shift to the shortcut.")
        queueMicrotask(() => recorder.startRecording())
        return
      }

      const conflict = findKeyboardShortcutConflict(action, binding)
      if (conflict) {
        setRecordingError(`Already used by ${conflict.label}. Try another.`)
        queueMicrotask(() => recorder.startRecording())
        return
      }

      setKeyboardShortcut(action, binding)
      const shortcut = KEYBOARD_SHORTCUT_DEFINITIONS.find(
        (definition) => definition.id === action
      )
      toast.success(`${shortcut?.label ?? "Shortcut"} updated`)
      setRecordingError(null)
      setEditingAction(null)
    },
    onCancel: () => {
      setRecordingError(null)
      setEditingAction(null)
    },
  })

  const startEditing = (action: KeyboardShortcutAction) => {
    recorder.cancelRecording()
    setRecordingError(null)
    setEditingAction(action)
    recorder.startRecording()
  }

  const resetShortcut = (action: KeyboardShortcutAction) => {
    if (editingAction() === action) recorder.cancelRecording()
    resetKeyboardShortcut(action)
    toast.success("Shortcut restored to its default")
  }

  const resetAll = () => {
    recorder.cancelRecording()
    resetAllKeyboardShortcuts()
    toast.success("All shortcuts restored to their defaults")
  }

  return (
    <div class="mx-auto w-full max-w-3xl space-y-7 px-4 py-6 sm:px-6 sm:py-8">
      <header class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="max-w-2xl">
            <h2 class="text-xl font-semibold tracking-tight text-foreground">
              Shortcut bindings
            </h2>
            <p class="mt-1.5 text-sm leading-6 text-muted-foreground">
              Choose the key combinations that keep Ditto close at hand.
              Bindings are saved on this device.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={customizedCount() === 0}
            onClick={resetAll}
          >
            <RotateCcw class="h-3.5 w-3.5" />
            Reset all
          </Button>
        </div>

        <div class="flex items-start gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-3 text-sm">
          <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-background text-primary ring-1 ring-border">
            <Show when={platform.isMac} fallback={<Keyboard class="h-4 w-4" />}>
              <Command class="h-4 w-4" />
            </Show>
          </span>
          <div>
            <p class="font-medium text-foreground">
              {platform.isMac ? "Apple keys" : "Windows and Linux keys"}
            </p>
            <p class="mt-0.5 leading-5 text-muted-foreground">
              The primary modifier adapts automatically: Command on Apple, Ctrl
              on Windows and Linux.
            </p>
          </div>
        </div>
      </header>

      <div class="space-y-7">
        <For each={shortcutGroups}>
          {(group) => (
            <section aria-labelledby={`keyboard-shortcut-group-${group}`}>
              <h3
                id={`keyboard-shortcut-group-${group}`}
                class="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                {group}
              </h3>
              <div class="overflow-hidden rounded-lg border border-border bg-card/80 shadow-sm">
                <For
                  each={KEYBOARD_SHORTCUT_DEFINITIONS.filter(
                    (shortcut) => shortcut.group === group
                  )}
                >
                  {(shortcut) => {
                    const isEditing = () => editingAction() === shortcut.id
                    return (
                      <div class="border-b border-border px-4 py-4 last:border-b-0">
                        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div class="min-w-0 pr-2">
                            <div class="flex flex-wrap items-center gap-2">
                              <h4 class="text-sm font-semibold text-foreground">
                                {shortcut.label}
                              </h4>
                              <Show
                                when={isKeyboardShortcutCustomized(shortcut.id)}
                              >
                                <span class="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                                  Custom
                                </span>
                              </Show>
                            </div>
                            <p class="mt-0.5 text-sm leading-5 text-muted-foreground">
                              {shortcut.description}
                            </p>
                          </div>

                          <div class="flex min-h-11 shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              class={cn(
                                "flex min-h-11 min-w-36 items-center justify-center rounded-md border px-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                                isEditing()
                                  ? "border-primary bg-primary/10 text-primary ring-1 ring-primary/30"
                                  : "border-border bg-muted/30 hover:bg-muted"
                              )}
                              onClick={() => startEditing(shortcut.id)}
                              aria-label={`Change ${shortcut.label} shortcut, currently ${shortcutAriaLabel(
                                keyboardShortcut(shortcut.id),
                                platform.isMac
                              )}`}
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
                                    Press new keys…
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
                                onClick={() => resetShortcut(shortcut.id)}
                                aria-label={`Reset ${shortcut.label} shortcut`}
                                title="Reset to default"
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
                              fallback="Hold at least one modifier, then press a key. Press Escape to cancel."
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
              </div>
            </section>
          )}
        </For>
      </div>

      <p class="px-1 text-xs leading-5 text-muted-foreground">
        App shortcuts work with desktop and hardware keyboards. Some
        combinations may remain reserved by your browser or operating system.
      </p>
    </div>
  )
}

export default KeyboardShortcutsTabContent
