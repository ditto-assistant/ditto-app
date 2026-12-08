import { createMemo, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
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
  type AgentMemorySettings,
  type ChatAppRecallPreference,
  chatAppProviderIsSelected,
} from "@/lib/memorySourcePreferences"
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

export function formatAgentMemorySettingsSummary(
  settings: AgentMemorySettings,
  t: TranslateFn
): string {
  if (!settings.automaticRecall) return t(msg("Recall off"))
  if (settings.chatAppRecall.mode === "all") {
    return t(msg("Recall on · All chats"))
  }
  if (
    settings.chatAppRecall.mode === "custom" &&
    settings.chatAppRecall.providers.length > 0
  ) {
    return t(msg("Recall on · {{count}} apps"), {
      count: settings.chatAppRecall.providers.length,
    })
  }
  return t(msg("Recall on"))
}

export interface InlineModelSummaryInput {
  modelDisplayLabel: string
  reasoningEffort: ReasoningEffort
  reasoningLabel: string
  hasReasoningLevels: boolean
  fusionActive: boolean
  memoryRecallEnabled: boolean
}

export function formatInlineModelChipLabel(
  input: InlineModelSummaryInput
): string {
  if (
    !input.fusionActive &&
    input.hasReasoningLevels &&
    input.reasoningEffort !== ""
  ) {
    return `${input.modelDisplayLabel} · ${input.reasoningLabel}`
  }
  return input.modelDisplayLabel
}

export function hasInlineModelOverrides(
  input: InlineModelSummaryInput
): boolean {
  if (!input.memoryRecallEnabled) return true
  if (
    !input.fusionActive &&
    input.hasReasoningLevels &&
    input.reasoningEffort !== ""
  ) {
    return true
  }
  return false
}

export interface ComposerMemorySubmenuProps {
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onChatAppRecallChange: (next: ChatAppRecallPreference) => void
  onToggleChatApp: (provider: string, enabled: boolean) => void
}

/**
 * Legacy progressive-disclosure submenu retained for non-`.product-shell`
 * trailing action rows.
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
        class="composer-context-menu-item min-h-10"
      >
        <span class="min-w-0 flex-1 truncate">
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
              value="all"
              class="composer-context-menu-item min-h-10"
            >
              <T>Use all connected chats</T>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              value="none"
              class="composer-context-menu-item min-h-10"
            >
              <T>Don&apos;t use chats elsewhere</T>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <Show
            when={props.chatApps().length > 0}
            fallback={
              <DropdownMenuItem
                class="composer-context-menu-item min-h-10"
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
                  class="composer-context-menu-item min-h-10"
                  aria-label={app.label}
                  checked={chatAppProviderIsSelected(
                    props.chatAppRecall(),
                    app.provider
                  )}
                  onChange={(enabled) =>
                    props.onToggleChatApp(app.provider, enabled)
                  }
                >
                  <span aria-hidden="true" class="inline-flex items-center">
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

export interface ComposerRecallMenuItemsProps {
  memoryRecallEnabled: () => boolean
  onRecallEnabledChange: (next: boolean) => void
  chatApps: () => readonly ChatAppRecallOption[]
  chatAppRecall: () => ChatAppRecallPreference
  onChatAppRecallChange: (next: ChatAppRecallPreference) => void
  onToggleChatApp: (provider: string, enabled: boolean) => void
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

export interface ComposerDesktopInlineModelControlProps {
  isUploading: () => boolean
  isMenuOpen: () => boolean
  onMenuOpenChange: (open: boolean) => void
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
  agentMemorySettings: () => AgentMemorySettings
  onOpenAgentMemorySettings: () => void
  onVibrateLight: () => void
}

/**
 * Option C Desktop inline model chip: sits directly inside the single-row
 * composer pill beside Mic/Live with zero expanding/collapsing top deck and no
 * standalone Memory button. Clicking opens one clean popover for Model,
 * Reasoning effort, and a quiet link to this agent's Memory & app settings.
 */
export function ComposerDesktopInlineModelControl(
  props: ComposerDesktopInlineModelControlProps
) {
  const t = useT()

  const summaryInput = createMemo<InlineModelSummaryInput>(() => ({
    modelDisplayLabel: props.modelDisplayLabel(),
    reasoningEffort: props.currentReasoningEffort(),
    reasoningLabel: props.currentReasoningLabel(),
    hasReasoningLevels: props.availableReasoningLevels().length > 0,
    fusionActive: props.fusionActive(),
    memoryRecallEnabled: props.agentMemorySettings().automaticRecall,
  }))

  const chipLabel = createMemo(() => formatInlineModelChipLabel(summaryInput()))
  const hasOverrides = createMemo(() => hasInlineModelOverrides(summaryInput()))
  const memorySummary = createMemo(() =>
    formatAgentMemorySettingsSummary(props.agentMemorySettings(), t)
  )

  const showReasoningSection = createMemo(
    () => !props.fusionActive() && props.availableReasoningLevels().length > 0
  )

  // Keep non-empty stored efforts distinct from "auto" even when the active
  // model does not list them so Automatic is not falsely checked and clicking
  // Automatic clears the stored override.
  const desktopReasoningValue = createMemo<string>(() => {
    const current = props.currentReasoningEffort()
    return current === "" ? "auto" : current
  })

  return (
    <DropdownMenu
      open={props.isMenuOpen()}
      onOpenChange={props.onMenuOpenChange}
      placement="top-end"
    >
      <DropdownMenuTrigger
        ref={props.modelTriggerRef}
        type="button"
        data-testid="composer-desktop-model-trigger"
        class="composer-inline-model-chip composer-model-chip"
        disabled={props.isUploading()}
        aria-label={props.modelAriaLabel()}
        aria-keyshortcuts={props.switchModelKeyShortcuts()}
        data-has-overrides={hasOverrides() ? "true" : undefined}
        data-memory-off={
          !props.agentMemorySettings().automaticRecall ? "true" : undefined
        }
        onPointerDown={(event) => {
          event.stopPropagation()
          if (event.button === 0) props.onVibrateLight()
        }}
      >
        <Show when={!props.agentMemorySettings().automaticRecall}>
          <span
            class="composer-inline-model-dot is-warn"
            data-testid="composer-desktop-memory-off-dot"
            aria-hidden="true"
          />
        </Show>
        <span class="composer-model-logo" aria-hidden="true">
          {props.modelIcon()}
        </span>
        <span class="composer-model-name">{chipLabel()}</span>
        <ChevronDown
          class="composer-model-chevron size-3.5 shrink-0 opacity-70"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        data-testid="composer-desktop-options-menu"
        class="composer-context-menu floating-menu portal-scope"
      >
        <DropdownMenuItem
          data-testid="composer-options-choose-model"
          class="composer-context-menu-item min-h-10"
          disabled={props.isUploading()}
          onSelect={() => {
            props.onMenuOpenChange(false)
            props.onOpenModelSwitch()
          }}
        >
          <BrandIcon name="models" />
          <span class="min-w-0 flex-1 truncate">
            <T>Choose model</T>
          </span>
          <DropdownMenuShortcut>
            {props.switchModelShortcutLabel()}
          </DropdownMenuShortcut>
        </DropdownMenuItem>

        <Show when={showReasoningSection()}>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel class="composer-context-menu-label">
              <T>Reasoning effort</T>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={desktopReasoningValue()}
              onChange={(value) => {
                props.onReasoningEffortChange(
                  value === "auto" ? "" : (value as ReasoningEffort)
                )
              }}
            >
              <DropdownMenuRadioItem
                value="auto"
                class="composer-context-menu-item min-h-10"
              >
                <T>Automatic</T>
              </DropdownMenuRadioItem>
              <For each={props.availableReasoningLevels()}>
                {(level) => (
                  <DropdownMenuRadioItem
                    value={level.value}
                    class="composer-context-menu-item min-h-10"
                  >
                    {level.label}
                  </DropdownMenuRadioItem>
                )}
              </For>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </Show>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-testid="composer-options-agent-memory-link"
          class="composer-context-menu-item min-h-10"
          onSelect={() => {
            props.onMenuOpenChange(false)
            props.onOpenAgentMemorySettings()
          }}
        >
          <SlidersHorizontal class="size-4 shrink-0" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">
            <T>Agent memory &amp; apps</T>
          </span>
          <span class="composer-menu-value">{memorySummary()}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface ComposerMobileInlineModelTriggerProps {
  isUploading: () => boolean
  isControlsSheetOpen: () => boolean
  triggerRef: (el: HTMLButtonElement) => void
  modelIcon: () => JSX.Element
  modelDisplayLabel: () => string
  modelAriaLabel: () => string
  switchModelKeyShortcuts: () => string
  fusionActive: () => boolean
  availableReasoningLevels: () => readonly ComposerReasoningLevel[]
  currentReasoningEffort: () => ReasoningEffort
  currentReasoningLabel: () => string
  agentMemorySettings: () => AgentMemorySettings
  onToggleControlsSheet: () => void
  onVibrateLight: () => void
}

/**
 * Option C Mobile inline model icon chip: stays inside the single-row pill
 * beside Mic/Live (44×44 hit target) with a subtle dot only when reasoning is
 * non-Auto or agent memory recall is off. Tapping opens the anchored Model &
 * reasoning sheet above the pill without shifting chat feed height.
 */
export function ComposerMobileInlineModelTrigger(
  props: ComposerMobileInlineModelTriggerProps
) {
  const summaryInput = createMemo<InlineModelSummaryInput>(() => ({
    modelDisplayLabel: props.modelDisplayLabel(),
    reasoningEffort: props.currentReasoningEffort(),
    reasoningLabel: props.currentReasoningLabel(),
    hasReasoningLevels: props.availableReasoningLevels().length > 0,
    fusionActive: props.fusionActive(),
    memoryRecallEnabled: props.agentMemorySettings().automaticRecall,
  }))

  const hasOverrides = createMemo(() => hasInlineModelOverrides(summaryInput()))

  return (
    <button
      ref={props.triggerRef}
      type="button"
      data-testid="composer-mobile-model-trigger"
      class="composer-mobile-inline-model-btn composer-model-chip"
      disabled={props.isUploading()}
      aria-label={props.modelAriaLabel()}
      aria-keyshortcuts={props.switchModelKeyShortcuts()}
      aria-expanded={props.isControlsSheetOpen() ? "true" : "false"}
      aria-controls="v2-composer-controls-sheet"
      data-has-overrides={hasOverrides() ? "true" : undefined}
      data-memory-off={
        !props.agentMemorySettings().automaticRecall ? "true" : undefined
      }
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.button === 0) props.onVibrateLight()
      }}
      onClick={(event) => {
        event.stopPropagation()
        props.onToggleControlsSheet()
      }}
    >
      <span class="composer-model-logo" aria-hidden="true">
        {props.modelIcon()}
      </span>
      <Show when={hasOverrides()}>
        <span
          class={
            !props.agentMemorySettings().automaticRecall
              ? "composer-controls-dot is-warn"
              : "composer-controls-dot"
          }
          data-testid="composer-mobile-controls-dot"
          aria-hidden="true"
        />
      </Show>
    </button>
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
  agentMemorySettings: () => AgentMemorySettings
  onOpenAgentMemorySettings: () => void
}

/**
 * Mobile anchored overlay sheet for Model, Reasoning effort, and a quiet
 * handoff to per-agent Memory & connected-app settings. Anchors above the
 * single-row pill with zero feed-height shift.
 */
export function ComposerMobileControlsSheet(
  props: ComposerMobileControlsSheetProps
) {
  const t = useT()

  const showReasoningSection = createMemo(
    () => !props.fusionActive() && props.availableReasoningLevels().length > 0
  )

  const memorySummary = createMemo(() =>
    formatAgentMemorySettingsSummary(props.agentMemorySettings(), t)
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
    const currentIndex = Math.max(0, options.indexOf(rovingReasoningOption()))
    let nextIndex: number | undefined
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % options.length
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + options.length) % options.length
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
      aria-label={t(msg("Model and reasoning controls"))}
      aria-hidden={!props.isOpen() ? "true" : "false"}
      inert={!props.isOpen()}
      tabindex={-1}
      onFocusIn={props.onFocusIn}
    >
      <div class="composer-controls-sheet-header">
        <span class="composer-controls-sheet-title">
          <T>Model &amp; reasoning</T>
        </span>
        <button
          type="button"
          class="composer-controls-sheet-close"
          aria-label={t(msg("Close model and reasoning controls"))}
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
          <button
            type="button"
            data-testid="composer-sheet-agent-memory-link"
            class="composer-context-menu-item composer-sheet-disclosure-row"
            tabindex={props.isOpen() ? 0 : -1}
            onClick={() => {
              props.onClose()
              props.onOpenAgentMemorySettings()
            }}
          >
            <span class="min-w-0 flex-1 truncate">
              <T>Agent memory &amp; apps</T>
            </span>
            <span class="composer-menu-value">{memorySummary()}</span>
            <ChevronRight class="size-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
