import { Keyboard } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import Modal from "@/components/modals/Modal"
import { msg, T, useT } from "@/i18n"
import { ModalId } from "@/hooks/useModal"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { getPlatformInfo } from "@/lib/platform"
import { FLAG_FOLD_THREADS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import {
  availableKeyboardShortcuts,
  keyboardShortcut,
  shortcutDisplayParts,
} from "@/lib/keyboardShortcuts"

interface Shortcut {
  binding: string
  description: string
}

interface ShortcutSection {
  title: string
  shortcuts: Shortcut[]
}

const KeyboardShortcutsModal: Component = () => {
  const t = useT()
  const { enterKeyBehavior } = useEnterKeyBehavior()
  const { isMac } = getPlatformInfo()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const appShortcuts = () =>
    availableKeyboardShortcuts({ threadsFolded: threadsFolded() })

  const messagingShortcuts = (): Shortcut[] => {
    const sendsBehavior = enterKeyBehavior() === "newline"
    return [
      {
        binding: sendsBehavior ? "Mod+Enter" : "Enter",
        description: t(msg("Send message")),
      },
      {
        binding: sendsBehavior ? "Enter" : "Mod+Enter",
        description: t(msg("New line")),
      },
      {
        binding: "Shift+ArrowUp",
        description: t(msg("Open compose (expand editor)")),
      },
      ...appShortcuts()
        .filter((shortcut) => shortcut.group === "Chat")
        .map((shortcut) => ({
          binding: keyboardShortcut(shortcut.id),
          description: shortcut.label,
        })),
    ]
  }

  const sections = (): ShortcutSection[] => [
    {
      title: t(msg("Navigation")),
      shortcuts: appShortcuts()
        .filter((shortcut) => shortcut.group === "Navigation")
        .map((shortcut) => ({
          binding: keyboardShortcut(shortcut.id),
          description: shortcut.label,
        })),
    },
    {
      title: t(msg("Messaging")),
      shortcuts: messagingShortcuts(),
    },
    {
      title: t(msg("General")),
      shortcuts: [
        { binding: "Escape", description: t(msg("Close modal or cancel")) },
      ],
    },
  ]

  return (
    <Modal
      id={ModalId.keyboardShortcuts}
      title={t(msg("Keyboard shortcuts"))}
      icon={<Keyboard class="h-5 w-5 text-primary" />}
      fixedCentered
      initialSize={{ width: 440, height: 400 }}
      notResizable
    >
      <div class="p-5 space-y-5">
        <For each={sections()}>
          {(section) => (
            <div>
              <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2.5">
                {section.title}
              </h3>
              <div class="space-y-2">
                <For each={section.shortcuts}>
                  {(shortcut) => {
                    const keys = () =>
                      shortcutDisplayParts(shortcut.binding, isMac)
                    return (
                      <div class="flex items-center justify-between">
                        <span class="text-sm text-foreground">
                          {shortcut.description}
                        </span>
                        <div class="flex items-center gap-1">
                          <For each={keys()}>
                            {(key, i) => (
                              <>
                                <Show when={i() > 0}>
                                  <span class="text-xs text-muted-foreground">
                                    +
                                  </span>
                                </Show>
                                <kbd class="inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded border border-border min-w-[24px]">
                                  {key}
                                </kbd>
                              </>
                            )}
                          </For>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </div>
            </div>
          )}
        </For>
        <p class="text-xs text-muted-foreground pt-1 border-t border-border">
          <T>
            Customize app shortcuts in Settings → General → Keyboard. Enter key
            behavior is in Settings → General → Appearance.
          </T>
        </p>
      </div>
    </Modal>
  )
}

export default KeyboardShortcutsModal
