import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  Check,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  X,
} from "@/components/shell/AppIcons"
import { BrandIcon } from "@/components/shell/Brand"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, T, useT } from "@/i18n"
import {
  type ChatAppRecallPreference,
  chatAppProviderIsSelected,
} from "@/lib/memorySourcePreferences"
import { cn } from "@/lib/utils"
import type { ReasoningEffort } from "@/types/llm"

export interface ChatAppRecallOption {
  provider: string
  label: string
  logoKey: string
}

export interface ComposerReasoningLevel {
  value: Exclude<ReasoningEffort, "">
  label: string
}

type TranslateFn = ReturnType<typeof useT>

export function formatChatAppRecallSummary(
  preference: ChatAppRecallPreference,
  chatApps: readonly ChatAppRecallOption[],
  t: TranslateFn
): string {
  if (preference.mode === "all") return t(msg("All"))
  if (preference.mode === "custom" && preference.providers.length > 0) {
    return t(msg("{{count}} active"), { count: preference.providers.length })
  }
  if (chatApps.length === 0) return t(msg("None connected"))
  return t(msg("Off"))
}

export interface OptionsSummaryInput {
  reasoningEffort: ReasoningEffort
  reasoningLabel: string
  hasReasoningLevels: boolean
  fusionActive: boolean
  memoryRecallEnabled: boolean
  chatAppRecall: ChatAppRecallPreference
  chatApps: readonly ChatAppRecallOption[]
}

/**
 * Compact badge text for the desktop options trigger. Stays empty when every
 * setting is at its default so the resting composer stays quiet.
 */
export function formatOptionsTriggerSummary(
  input: OptionsSummaryInput,
  t: TranslateFn
): string {
  const parts: string[] = []
  if (
    !input.fusionActive &&
    input.hasReasoningLevels &&
    input.reasoningEffort !== ""
  ) {
    parts.push(input.reasoningLabel)
  }
  if (input.memoryRecallEnabled) {
    if (input.chatAppRecall.mode === "all") {
      parts.push(t(msg("All chats")))
    } else if (
      input.chatAppRecall.mode === "custom" &&
      input.chatAppRecall.providers.length > 0
    ) {
      parts.push(
        t(msg("+{{count}} chats"), {
          count: input.chatAppRecall.providers.length,
        })
      )
    }
  }
  return parts.join(" · ")
}

export function hasActiveControlOverrides(input: OptionsSummaryInput): boolean {
  if (!input.memoryRecallEnabled) return true
  if (
    !input.fusionActive &&
    input.hasReasoningLevels &&
    input.reasoningEffort !== ""
  ) {
    return true
  }
  if (input.chatAppRecall.mode === "all") return true
  if (
    input.chatAppRecall.mode === "custom" &&
    input.chatAppRecall.providers.length > 0
  ) {
    return true
  }
  return false
}

export function formatMobileControlsAttachSummary(
  input: OptionsSummaryInput,
  t: TranslateFn
): string {
  const parts: string[] = [
    input.memoryRecallEnabled ? t(msg("Memory on")) : t(msg("Memory off")),
  ]
  if (
    !input.fusionActive &&
    input.hasReasoningLevels &&
    input.reasoningEffort !== ""
  ) {
    parts.push(input.reasoningLabel)
  }
  if (input.memoryRecallEnabled) {
    if (input.chatAppRecall.mode === "all") {
      parts.push(t(msg("All chats")))
    } else if (
      input.chatAppRecall.mode === "custom" &&
      input.chatAppRecall.providers.length > 0
    ) {
      parts.push(
        t(msg("+{{count}}"), { count: input.chatAppRecall.providers.length })
      )
    }
  }
  return parts.join(" · ")
}

export interface ComposerMemorySubmenuProps {
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onChatAppRecallChange: (next: ChatAppRecallPreference) => void
  onToggleChatApp: (provider: string, enabled: boolean) => void
}

/**
 * Progressive-disclosure submenu for cross-Space chat recall sources.
 * Keeps Kobalte's DropdownMenuLabel inside DropdownMenuGroup.
 */
export function ComposerMemorySubmenuItems(props: ComposerMemorySubmenuProps) {
  const t = useT()
  const summary = createMemo(() =>
    formatChatAppRecallSummary(props.chatAppRecall(), props.chatApps(), t)
  )

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        data-testid="composer-memory-spaces-subtrigger"
        class="composer-context-menu-item min-h-11 justify-between"
      >
        <span>
          <T>Chats in other Spaces</T>
        </span>
        <span class="composer-menu-value">{summary()}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent class="composer-context-submenu floating-menu portal-scope">
        <DropdownMenuGroup>
          <DropdownMenuLabel class="composer-context-menu-label">
            <T>Chats in other Spaces</T>
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={
              props.chatAppRecall().mode === "all" ||
              props.chatAppRecall().mode === "none"
                ? props.chatAppRecall().mode
                : ""
            }
            onChange={(value) => {
              if (value === "all" || value === "none") {
                props.onChatAppRecallChange({ mode: value, providers: [] })
              }
            }}
          >
            <DropdownMenuRadioItem
              class="composer-context-menu-item min-h-11"
              value="all"
            >
              <T>Use all connected chats</T>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              class="composer-context-menu-item min-h-11"
              value="none"
            >
              <T>Don't use chats elsewhere</T>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <Show
            when={props.chatApps().length > 0}
            fallback={
              <DropdownMenuItem
                class="composer-context-menu-item min-h-11"
                disabled
              >
                <T>No chats connected</T>
              </DropdownMenuItem>
            }
          >
            <DropdownMenuSeparator />
            <For each={props.chatApps()}>
              {(app) => (
                <DropdownMenuCheckboxItem
                  class="composer-context-menu-item min-h-11"
                  checked={chatAppProviderIsSelected(
                    props.chatAppRecall(),
                    app.provider
                  )}
                  onChange={(enabled) =>
                    props.onToggleChatApp(app.provider, enabled)
                  }
                >
                  <span aria-hidden="true">
                    <ConnectorLogo logoKey={app.logoKey} size={16} />
                  </span>
                  <span>{app.label}</span>
                </DropdownMenuCheckboxItem>
              )}
            </For>
          </Show>
        </DropdownMenuGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

export interface ComposerRecallMenuItemsProps extends ComposerMemorySubmenuProps {
  memoryRecallEnabled: () => boolean
  onRecallEnabledChange: (enabled: boolean) => void
}

export function ComposerRecallMenuItems(props: ComposerRecallMenuItemsProps) {
  return (
    <>
      <DropdownMenuCheckboxItem
        class="min-h-11"
        checked={props.memoryRecallEnabled()}
        onChange={props.onRecallEnabledChange}
      >
        <T>Automatic recall</T>
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <ComposerMemorySubmenuItems
        chatApps={props.chatApps}
        chatAppRecall={props.chatAppRecall}
        onChatAppRecallChange={props.onChatAppRecallChange}
        onToggleChatApp={props.onToggleChatApp}
      />
    </>
  )
}

export interface ComposerDesktopContextControlsProps {
  isContextPanelVisible: () => boolean
  isUploading: () => boolean
  isModelSwitchOpen: () => boolean
  isOptionsMenuOpen: () => boolean
  onOptionsMenuOpenChange: (open: boolean) => void
  onOptionsMenuEscape: () => void
  modelTriggerRef: (el: HTMLButtonElement) => void
  modelIcon: () => JSX.Element
  modelDisplayLabel: () => string
  modelAriaLabel: () => string
  switchModelKeyShortcuts: () => string
  switchModelShortcutLabel: () => string
  onOpenModelSwitch: () => void
  fusionActive: () => boolean
  availableReasoningLevels: () => readonly ComposerReasoningLevel[]
  currentReasoningEffort: () => ReasoningEffort
  currentReasoningLabel: () => string
  onReasoningEffortChange: (effort: ReasoningEffort) => void
  memoryRecallEnabled: () => boolean
  memoryRecallOnHint: string
  memoryRecallOffHint: string
  onRecallEnabledChange: (enabled: boolean) => void
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onChatAppRecallChange: (next: ChatAppRecallPreference) => void
  onToggleChatApp: (provider: string, enabled: boolean) => void
  onVibrateLight: () => void
}

/**
 * Desktop composer context controls:
 * - Inline primary actions: 1-click Memory recall toggle + 1-click Model picker trigger.
 * - Single progressive-disclosure Options menu for less-used controls:
 *   Reasoning effort + Memory recall sync + Chats in other Spaces submenu.
 */
export function ComposerDesktopContextControls(
  props: ComposerDesktopContextControlsProps
) {
  const t = useT()

  const summaryInput = createMemo<OptionsSummaryInput>(() => ({
    reasoningEffort: props.currentReasoningEffort(),
    reasoningLabel: props.currentReasoningLabel(),
    hasReasoningLevels: props.availableReasoningLevels().length > 0,
    fusionActive: props.fusionActive(),
    memoryRecallEnabled: props.memoryRecallEnabled(),
    chatAppRecall: props.chatAppRecall(),
    chatApps: props.chatApps(),
  }))

  const optionsSummary = createMemo(() =>
    formatOptionsTriggerSummary(summaryInput(), t)
  )

  const optionsAriaLabel = createMemo(() => {
    const summary = optionsSummary()
    return summary
      ? t(msg("Model and memory options: {{summary}}"), { summary })
      : t(msg("Model and memory options"))
  })

  const showReasoningSection = createMemo(
    () => !props.fusionActive() && props.availableReasoningLevels().length > 0
  )

  // Keep non-empty stored efforts distinct from "auto" even when the active
  // model does not list them: SendMessage still surfaces and submits the raw
  // preference, so leaving no radio checked avoids falsely claiming Automatic
  // and lets clicking Automatic clear the stored override.
  const desktopReasoningValue = createMemo<string>(() => {
    const current = props.currentReasoningEffort()
    return current === "" ? "auto" : current
  })

  return (
    <>
      <button
        type="button"
        data-testid="composer-desktop-memory-toggle"
        class="composer-context-chip composer-recall-chip"
        title={
          props.memoryRecallEnabled()
            ? props.memoryRecallOnHint
            : props.memoryRecallOffHint
        }
        aria-label={
          props.memoryRecallEnabled()
            ? t(msg("Memory recall on"))
            : t(msg("Memory recall off"))
        }
        aria-pressed={props.memoryRecallEnabled() ? "true" : "false"}
        tabindex={props.isContextPanelVisible() ? 0 : -1}
        disabled={!props.isContextPanelVisible()}
        onPointerDown={(event) => {
          event.stopPropagation()
          if (event.button === 0) {
            event.preventDefault()
            props.onVibrateLight()
          }
        }}
        onClick={(event) => {
          event.stopPropagation()
          props.onRecallEnabledChange(!props.memoryRecallEnabled())
        }}
      >
        <BrandIcon name="bookmark" />
        <span class="composer-recall-label">
          {props.memoryRecallEnabled()
            ? t(msg("Memory"))
            : t(msg("Memory off"))}
        </span>
      </button>

      <div class="composer-desktop-model-group">
        <button
          ref={props.modelTriggerRef}
          type="button"
          data-testid="composer-desktop-model-trigger"
          class="composer-context-chip composer-model-chip"
          aria-label={props.modelAriaLabel()}
          aria-keyshortcuts={props.switchModelKeyShortcuts()}
          aria-expanded={props.isModelSwitchOpen() ? "true" : "false"}
          tabindex={props.isContextPanelVisible() ? 0 : -1}
          disabled={!props.isContextPanelVisible() || props.isUploading()}
          onPointerDown={(event) => {
            event.stopPropagation()
            if (event.button === 0) {
              event.preventDefault()
              props.onVibrateLight()
            }
          }}
          onClick={(event) => {
            event.stopPropagation()
            props.onOpenModelSwitch()
          }}
        >
          <span class="composer-model-logo" aria-hidden="true">
            {props.modelIcon()}
          </span>
          <span class="composer-model-name">{props.modelDisplayLabel()}</span>
          <ChevronDown class="size-3 shrink-0" aria-hidden="true" />
        </button>

        <DropdownMenu
          placement="top-end"
          open={props.isOptionsMenuOpen()}
          onOpenChange={props.onOptionsMenuOpenChange}
        >
          <DropdownMenuTrigger
            type="button"
            data-testid="composer-desktop-options-trigger"
            class="composer-context-chip composer-options-chip"
            aria-label={optionsAriaLabel()}
            title={t(msg("Model and memory options"))}
            data-has-overrides={
              hasActiveControlOverrides(summaryInput()) ? "true" : undefined
            }
            tabindex={props.isContextPanelVisible() ? 0 : -1}
            disabled={!props.isContextPanelVisible()}
            onPointerDown={(event) => {
              event.stopPropagation()
              if (event.button === 0) {
                props.onVibrateLight()
              }
            }}
          >
            <SlidersHorizontal class="size-4 shrink-0" aria-hidden="true" />
            <Show when={optionsSummary()}>
              <span class="composer-options-summary">{optionsSummary()}</span>
            </Show>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            data-testid="composer-desktop-options-menu"
            class="composer-context-menu floating-menu portal-scope"
            aria-label={t(msg("Model and memory options"))}
            onEscapeKeyDown={props.onOptionsMenuEscape}
          >
            <Show when={showReasoningSection()}>
              <DropdownMenuGroup>
                <DropdownMenuLabel class="composer-context-menu-label">
                  <T>Reasoning effort</T>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={desktopReasoningValue()}
                  onChange={(value) =>
                    props.onReasoningEffortChange(
                      (value === "auto" ? "" : value) as ReasoningEffort
                    )
                  }
                >
                  <DropdownMenuRadioItem
                    class="composer-context-menu-item"
                    value="auto"
                  >
                    <T>Automatic</T>
                  </DropdownMenuRadioItem>
                  <For each={props.availableReasoningLevels()}>
                    {(level) => (
                      <DropdownMenuRadioItem
                        class="composer-context-menu-item"
                        value={level.value}
                      >
                        {level.label}
                      </DropdownMenuRadioItem>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </Show>

            <DropdownMenuGroup>
              <DropdownMenuLabel class="composer-context-menu-label">
                <T>Memory</T>
              </DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                class="composer-context-menu-item min-h-11"
                checked={props.memoryRecallEnabled()}
                onChange={props.onRecallEnabledChange}
              >
                <T>Automatic recall</T>
              </DropdownMenuCheckboxItem>
              <ComposerMemorySubmenuItems
                chatApps={props.chatApps}
                chatAppRecall={props.chatAppRecall}
                onChatAppRecallChange={props.onChatAppRecallChange}
                onToggleChatApp={props.onToggleChatApp}
              />
            </DropdownMenuGroup>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              class="composer-context-menu-item"
              disabled={props.isUploading()}
              onSelect={props.onOpenModelSwitch}
            >
              <BrandIcon name="models" />
              <span>
                <T>Choose model</T>
              </span>
              <Show when={props.switchModelShortcutLabel()}>
                <DropdownMenuShortcut>
                  {props.switchModelShortcutLabel()}
                </DropdownMenuShortcut>
              </Show>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}

export interface ComposerMobilePrimaryControlsProps {
  isContextPanelVisible: () => boolean
  isUploading: () => boolean
  isMobileModelPickerOpen: () => boolean
  isMobileControlsSheetOpen: () => boolean
  modelTriggerRef: (el: HTMLButtonElement) => void
  controlsTriggerRef: (el: HTMLButtonElement) => void
  modelIcon: () => JSX.Element
  modelDisplayLabel: () => string
  modelAriaLabel: () => string
  switchModelKeyShortcuts: () => string
  fusionActive: () => boolean
  availableReasoningLevels: () => readonly ComposerReasoningLevel[]
  currentReasoningEffort: () => ReasoningEffort
  currentReasoningLabel: () => string
  memoryRecallEnabled: () => boolean
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onToggleModelPicker: () => void
  onToggleControlsSheet: () => void
  onPreserveFocus: (
    event: PointerEvent & { currentTarget: HTMLButtonElement }
  ) => void
  onCompleteTap: (event: PointerEvent) => boolean
  onCancelTap: (event: PointerEvent) => void
  onSwallowTapClick: (event: PointerEvent) => void
}

/**
 * Mobile compact primary row controls:
 * - 1-tap Model chip opening the mobile model picker sheet.
 * - Compact 44x44 Controls icon button opening the mobile Model & Memory sheet
 *   (with a quiet indicator dot when non-default overrides are active).
 */
export function ComposerMobilePrimaryControls(
  props: ComposerMobilePrimaryControlsProps
) {
  const t = useT()

  const summaryInput = createMemo<OptionsSummaryInput>(() => ({
    reasoningEffort: props.currentReasoningEffort(),
    reasoningLabel: props.currentReasoningLabel(),
    hasReasoningLevels: props.availableReasoningLevels().length > 0,
    fusionActive: props.fusionActive(),
    memoryRecallEnabled: props.memoryRecallEnabled(),
    chatAppRecall: props.chatAppRecall(),
    chatApps: props.chatApps(),
  }))

  const hasOverrides = createMemo(() =>
    hasActiveControlOverrides(summaryInput())
  )

  const controlsAriaLabel = createMemo(() => {
    const summary = formatMobileControlsAttachSummary(summaryInput(), t)
    return hasOverrides()
      ? t(msg("Model and memory controls: {{summary}}"), { summary })
      : t(msg("Model and memory controls"))
  })

  return (
    <>
      <button
        ref={props.modelTriggerRef}
        type="button"
        data-testid="composer-mobile-model-trigger"
        class="composer-context-chip composer-model-chip"
        aria-label={props.modelAriaLabel()}
        aria-keyshortcuts={props.switchModelKeyShortcuts()}
        aria-expanded={props.isMobileModelPickerOpen() ? "true" : "false"}
        aria-controls="v2-composer-model-picker"
        tabindex={props.isContextPanelVisible() ? 0 : -1}
        disabled={!props.isContextPanelVisible() || props.isUploading()}
        onClick={(event) => {
          if (event.detail === 0) {
            props.onToggleModelPicker()
            return
          }
          event.preventDefault()
          event.stopPropagation()
        }}
        onPointerDown={(event) => {
          event.stopPropagation()
          props.onPreserveFocus(event)
        }}
        onPointerUp={(event) => {
          event.stopPropagation()
          if (props.onCompleteTap(event)) {
            if (!props.isMobileModelPickerOpen()) {
              props.onSwallowTapClick(event)
            }
            props.onToggleModelPicker()
          }
        }}
        onPointerCancel={(event) => {
          event.stopPropagation()
          props.onCancelTap(event)
        }}
      >
        <span class="composer-model-logo" aria-hidden="true">
          {props.modelIcon()}
        </span>
        <span class="composer-model-name">{props.modelDisplayLabel()}</span>
        <ChevronDown class="size-3 shrink-0" aria-hidden="true" />
      </button>

      <button
        ref={props.controlsTriggerRef}
        type="button"
        data-testid="composer-mobile-controls-trigger"
        class="composer-context-chip composer-mobile-controls-trigger"
        aria-label={controlsAriaLabel()}
        aria-expanded={props.isMobileControlsSheetOpen() ? "true" : "false"}
        aria-controls="v2-composer-controls-sheet"
        data-has-overrides={hasOverrides() ? "true" : undefined}
        tabindex={props.isContextPanelVisible() ? 0 : -1}
        disabled={!props.isContextPanelVisible()}
        onClick={(event) => {
          if (event.detail === 0) {
            props.onToggleControlsSheet()
            return
          }
          event.preventDefault()
          event.stopPropagation()
        }}
        onPointerDown={(event) => {
          event.stopPropagation()
          props.onPreserveFocus(event)
        }}
        onPointerUp={(event) => {
          event.stopPropagation()
          if (props.onCompleteTap(event)) {
            if (!props.isMobileControlsSheetOpen()) {
              props.onSwallowTapClick(event)
            }
            props.onToggleControlsSheet()
          }
        }}
        onPointerCancel={(event) => {
          event.stopPropagation()
          props.onCancelTap(event)
        }}
      >
        <SlidersHorizontal class="size-4 shrink-0" aria-hidden="true" />
        <Show when={hasOverrides()}>
          <span
            class="composer-controls-dot"
            data-testid="composer-mobile-controls-dot"
            aria-hidden="true"
          />
        </Show>
      </button>
    </>
  )
}

export interface ComposerMobileControlsSheetProps {
  isOpen: () => boolean
  sheetRef: (el: HTMLDivElement) => void
  onFocusIn: () => void
  onClose: () => void
  isUploading: () => boolean
  modelIcon: () => JSX.Element
  modelDisplayLabel: () => string
  modelFullLabel: () => string
  onOpenModelPicker: () => void
  fusionActive: () => boolean
  availableReasoningLevels: () => readonly ComposerReasoningLevel[]
  currentReasoningEffort: () => ReasoningEffort
  onReasoningEffortChange: (effort: ReasoningEffort) => void
  memoryRecallEnabled: () => boolean
  onRecallEnabledChange: (enabled: boolean) => void
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onChatAppRecallChange: (next: ChatAppRecallPreference) => void
  onToggleChatApp: (provider: string, enabled: boolean) => void
}

/**
 * Mobile overlay sheet for Model, Reasoning effort, and Memory controls.
 * Anchors above the composer card (zero feed-height change) and keeps
 * cross-Space chat recall sources tucked behind a progressive disclosure row.
 */
export function ComposerMobileControlsSheet(
  props: ComposerMobileControlsSheetProps
) {
  const t = useT()
  const [spacesExpanded, setSpacesExpanded] = createSignal(false)

  createEffect(
    () => props.isOpen(),
    (open) => {
      if (!open) setSpacesExpanded(false)
    }
  )

  const spacesSummary = createMemo(() =>
    formatChatAppRecallSummary(props.chatAppRecall(), props.chatApps(), t)
  )

  const showReasoningSection = createMemo(
    () => !props.fusionActive() && props.availableReasoningLevels().length > 0
  )

  const reasoningOptions = createMemo<readonly ReasoningEffort[]>(() => [
    "",
    ...props.availableReasoningLevels().map((level) => level.value),
  ])

  // Checked state tracks the raw preference (so an unsupported stored effort
  // does not falsely check Automatic), while roving tabIndex keeps index 0
  // ("Automatic") tabbable per WAI-ARIA radio-group guidance when none match.
  const rovingReasoningOption = createMemo<ReasoningEffort>(() => {
    const current = props.currentReasoningEffort()
    return reasoningOptions().includes(current) ? current : ""
  })

  const handleReasoningKeyDown = (event: KeyboardEvent): void => {
    const options = reasoningOptions()
    if (options.length === 0) return
    const currentIndex = options.indexOf(props.currentReasoningEffort())
    let nextIndex: number | undefined
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % options.length
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex =
        currentIndex === -1
          ? options.length - 1
          : (currentIndex - 1 + options.length) % options.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = options.length - 1
    }
    if (nextIndex === undefined) return
    event.preventDefault()
    const nextValue = options[nextIndex]
    if (nextValue === undefined) return
    props.onReasoningEffortChange(nextValue)
    const group = event.currentTarget as HTMLElement | null
    const radios = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    radios?.[nextIndex]?.focus({ preventScroll: true })
  }

  return (
    <div
      id="v2-composer-controls-sheet"
      ref={props.sheetRef}
      data-testid="composer-mobile-controls-sheet"
      class="composer-deck-panel composer-controls-sheet-panel"
      data-active={props.isOpen() ? "true" : "false"}
      role="region"
      aria-label={t(msg("Model and memory controls"))}
      aria-hidden={!props.isOpen() ? "true" : "false"}
      inert={!props.isOpen()}
      tabindex={-1}
      onFocusIn={props.onFocusIn}
    >
      <div class="composer-controls-sheet-header">
        <span class="composer-controls-sheet-title">
          <T>Model & memory</T>
        </span>
        <button
          type="button"
          class="composer-controls-sheet-close"
          aria-label={t(msg("Close model and memory controls"))}
          tabindex={props.isOpen() ? 0 : -1}
          onClick={props.onClose}
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>

      <div class="composer-controls-sheet-body">
        <div class="composer-controls-sheet-section">
          <div class="composer-context-menu-label">
            <T>Model</T>
          </div>
          <button
            type="button"
            data-testid="composer-sheet-choose-model"
            class="composer-context-menu-item composer-model-choice"
            disabled={props.isUploading()}
            tabindex={props.isOpen() ? 0 : -1}
            aria-label={t(msg("Choose model: {{model}}"), {
              model: props.modelFullLabel(),
            })}
            onClick={props.onOpenModelPicker}
          >
            <span class="composer-model-choice-logo" aria-hidden="true">
              {props.modelIcon()}
            </span>
            <span class="composer-model-choice-name">
              {props.modelDisplayLabel()}
            </span>
            <ChevronRight
              class="composer-model-choice-chevron"
              aria-hidden="true"
            />
            <span class="composer-menu-value">
              <T>Change model</T>
            </span>
          </button>
        </div>

        <Show when={showReasoningSection()}>
          <div class="composer-controls-sheet-section">
            <div class="composer-context-menu-label">
              <T>Reasoning effort</T>
            </div>
            <div
              class="composer-reasoning-options"
              role="radiogroup"
              aria-label={t(msg("Reasoning effort"))}
              onKeyDown={handleReasoningKeyDown}
            >
              <button
                type="button"
                role="radio"
                class="composer-context-menu-item"
                aria-checked={
                  props.currentReasoningEffort() === "" ? "true" : "false"
                }
                tabindex={
                  props.isOpen() && rovingReasoningOption() === "" ? 0 : -1
                }
                onClick={() => props.onReasoningEffortChange("")}
              >
                <span>
                  <T>Automatic</T>
                </span>
                <Show when={props.currentReasoningEffort() === ""}>
                  <BrandIcon name="check" />
                </Show>
              </button>
              <For each={props.availableReasoningLevels()}>
                {(level) => (
                  <button
                    type="button"
                    role="radio"
                    class="composer-context-menu-item"
                    aria-checked={
                      props.currentReasoningEffort() === level.value
                        ? "true"
                        : "false"
                    }
                    tabindex={
                      props.isOpen() && rovingReasoningOption() === level.value
                        ? 0
                        : -1
                    }
                    onClick={() => props.onReasoningEffortChange(level.value)}
                  >
                    <span>{level.label}</span>
                    <Show when={props.currentReasoningEffort() === level.value}>
                      <BrandIcon name="check" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <div class="composer-controls-sheet-section">
          <div class="composer-context-menu-label">
            <T>Memory</T>
          </div>
          <button
            type="button"
            role="switch"
            data-testid="composer-sheet-memory-toggle"
            class="composer-context-menu-item composer-sheet-switch-row"
            aria-checked={props.memoryRecallEnabled() ? "true" : "false"}
            tabindex={props.isOpen() ? 0 : -1}
            onClick={() =>
              props.onRecallEnabledChange(!props.memoryRecallEnabled())
            }
          >
            <span class="composer-sheet-switch-copy">
              <span class="composer-sheet-switch-label">
                <T>Automatic recall</T>
              </span>
              <Show when={!props.memoryRecallEnabled()}>
                <span class="composer-sheet-switch-hint">
                  <T>
                    Recent chat stays available; ask Ditto to search anytime
                  </T>
                </span>
              </Show>
            </span>
            <span
              class={cn(
                "composer-sheet-switch-track",
                props.memoryRecallEnabled() && "is-on"
              )}
              aria-hidden="true"
            >
              <span class="composer-sheet-switch-thumb" />
            </span>
          </button>

          <button
            type="button"
            data-testid="composer-sheet-spaces-disclosure"
            class="composer-context-menu-item composer-sheet-disclosure-row"
            aria-expanded={spacesExpanded() ? "true" : "false"}
            aria-controls="v2-composer-sheet-spaces-panel"
            tabindex={props.isOpen() ? 0 : -1}
            onClick={() => setSpacesExpanded((open) => !open)}
          >
            <span>
              <T>Chats in other Spaces</T>
            </span>
            <span class="composer-menu-value">{spacesSummary()}</span>
            <ChevronDown
              class={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                spacesExpanded() && "rotate-180"
              )}
              aria-hidden="true"
            />
          </button>

          <Show when={spacesExpanded()}>
            <div
              id="v2-composer-sheet-spaces-panel"
              data-testid="composer-sheet-spaces-panel"
              class="composer-sheet-spaces-panel"
            >
              <button
                type="button"
                class="composer-context-menu-item"
                aria-pressed={
                  props.chatAppRecall().mode === "all" ? "true" : "false"
                }
                tabindex={props.isOpen() ? 0 : -1}
                onClick={() =>
                  props.onChatAppRecallChange({ mode: "all", providers: [] })
                }
              >
                <span>
                  <T>Use all connected chats</T>
                </span>
                <Show when={props.chatAppRecall().mode === "all"}>
                  <Check class="ml-auto size-4" aria-hidden="true" />
                </Show>
              </button>
              <button
                type="button"
                class="composer-context-menu-item"
                aria-pressed={
                  props.chatAppRecall().mode === "none" ? "true" : "false"
                }
                tabindex={props.isOpen() ? 0 : -1}
                onClick={() =>
                  props.onChatAppRecallChange({ mode: "none", providers: [] })
                }
              >
                <span>
                  <T>Don't use chats elsewhere</T>
                </span>
                <Show when={props.chatAppRecall().mode === "none"}>
                  <Check class="ml-auto size-4" aria-hidden="true" />
                </Show>
              </button>
              <Show
                when={props.chatApps().length > 0}
                fallback={
                  <div class="composer-context-menu-note">
                    <T>No chats connected</T>
                  </div>
                }
              >
                <For each={props.chatApps()}>
                  {(app) => {
                    const selected = () =>
                      chatAppProviderIsSelected(
                        props.chatAppRecall(),
                        app.provider
                      )
                    return (
                      <button
                        type="button"
                        role="checkbox"
                        class="composer-context-menu-item"
                        aria-label={app.label}
                        aria-checked={selected() ? "true" : "false"}
                        tabindex={props.isOpen() ? 0 : -1}
                        onClick={() =>
                          props.onToggleChatApp(app.provider, !selected())
                        }
                      >
                        <span aria-hidden="true">
                          <ConnectorLogo logoKey={app.logoKey} size={16} />
                        </span>
                        <span>{app.label}</span>
                        <Show when={selected()}>
                          <Check class="ml-auto size-4" aria-hidden="true" />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </Show>
            </div>
          </Show>
        </div>
      </div>
    </div>
  )
}
