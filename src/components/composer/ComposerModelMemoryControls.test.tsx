import { cleanup, fireEvent, render, within } from "@solidjs/testing-library"
import { createContext, createSignal, flush, omit, useContext } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type ChatAppRecallOption,
  ComposerDesktopContextControls,
  ComposerMobileControlsSheet,
  ComposerMobilePrimaryControls,
  type ComposerReasoningLevel,
  formatChatAppRecallSummary,
  formatMobileControlsAttachSummary,
  formatOptionsTriggerSummary,
  hasActiveControlOverrides,
} from "./ComposerModelMemoryControls"
import type { ChatAppRecallPreference } from "@/lib/memorySourcePreferences"
import type { ReasoningEffort } from "@/types/llm"

const RadioGroupValueContext = createContext<() => string | undefined>(
  () => undefined
)

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: (props: { open?: boolean; children?: unknown }) => (
    <div data-testid="mock-dropdown" data-open={props.open ? "true" : "false"}>
      {props.children as any}
    </div>
  ),
  DropdownMenuTrigger: (props: Record<string, unknown>) => (
    <button {...(omit(props, "children") as any)}>
      {props.children as any}
    </button>
  ),
  DropdownMenuContent: (props: Record<string, unknown>) => (
    <div role="menu" {...(omit(props, "children") as any)}>
      {props.children as any}
    </div>
  ),
  DropdownMenuGroup: (props: { children?: unknown }) => (
    <div role="group">{props.children as any}</div>
  ),
  DropdownMenuLabel: (props: Record<string, unknown>) => {
    const { children, ...rest } = props
    return <div {...(rest as any)}>{children as any}</div>
  },
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: (props: Record<string, unknown>) => {
    const { children, onSelect, onClick, ...rest } = props
    return (
      <button
        type="button"
        role="menuitem"
        {...(rest as any)}
        onClick={(event) => {
          ;(onClick as ((e: MouseEvent) => void) | undefined)?.(event)
          ;(onSelect as (() => void) | undefined)?.()
        }}
      >
        {children as any}
      </button>
    )
  },
  DropdownMenuCheckboxItem: (props: Record<string, unknown>) => {
    const { children, checked, onChange, ...rest } = props
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked ? "true" : "false"}
        {...(rest as any)}
        onClick={() =>
          (onChange as ((next: boolean) => void) | undefined)?.(!checked)
        }
      >
        {children as any}
      </button>
    )
  },
  DropdownMenuRadioGroup: (props: {
    value?: string
    onChange?: (next: string) => void
    children?: unknown
  }) => (
    <RadioGroupValueContext value={() => props.value}>
      <div
        role="radiogroup"
        data-radio-value={props.value}
        onClick={(event) => {
          const item = (
            event.target as HTMLElement | null
          )?.closest<HTMLElement>("[data-radio-item-value]")
          const next = item?.dataset.radioItemValue
          if (next !== undefined && next !== props.value) props.onChange?.(next)
        }}
      >
        {props.children as any}
      </div>
    </RadioGroupValueContext>
  ),
  DropdownMenuRadioItem: (props: Record<string, unknown>) => {
    const groupValue = useContext(RadioGroupValueContext)
    return (
      <button
        type="button"
        role="menuitemradio"
        aria-checked={
          groupValue() === String(props.value ?? "") ? "true" : "false"
        }
        data-radio-item-value={String(props.value ?? "")}
        {...(omit(props, "children", "value") as any)}
      >
        {props.children as any}
      </button>
    )
  },
  DropdownMenuSub: (props: { children?: unknown }) => (
    <div data-testid="mock-submenu">{props.children as any}</div>
  ),
  DropdownMenuSubTrigger: (props: Record<string, unknown>) => {
    const { children, ...rest } = props
    return (
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        {...(rest as any)}
      >
        {children as any}
      </button>
    )
  },
  DropdownMenuSubContent: (props: Record<string, unknown>) => {
    const { children, ...rest } = props
    return (
      <div role="menu" data-testid="mock-submenu-content" {...(rest as any)}>
        {children as any}
      </div>
    )
  },
  DropdownMenuShortcut: (props: { children?: unknown }) => (
    <span data-testid="mock-shortcut">{props.children as any}</span>
  ),
}))

const identityT = (
  message: { id?: string; message?: string } | string,
  values?: Record<string, string | number>
) => {
  let text =
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "")
  if (values) {
    for (const [key, value] of Object.entries(values)) {
      text = text.replaceAll(`{{${key}}}`, String(value))
    }
  }
  return text
}

const SAMPLE_CHAT_APPS: readonly ChatAppRecallOption[] = [
  { provider: "telegram", label: "Telegram", logoKey: "telegram" },
  { provider: "slack", label: "Slack", logoKey: "slack" },
]

const SAMPLE_REASONING_LEVELS: readonly ComposerReasoningLevel[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Med" },
  { value: "high", label: "High" },
]

afterEach(() => {
  cleanup()
})

describe("ComposerModelMemoryControls helpers", () => {
  it("keeps desktop options trigger quiet at defaults and surfaces non-default overrides", () => {
    const base = {
      reasoningEffort: "" as ReasoningEffort,
      reasoningLabel: "Auto",
      hasReasoningLevels: true,
      fusionActive: false,
      memoryRecallEnabled: true,
      chatAppRecall: { mode: "none", providers: [] } as ChatAppRecallPreference,
      chatApps: SAMPLE_CHAT_APPS,
    }

    expect(formatOptionsTriggerSummary(base, identityT as any)).toBe("")
    expect(hasActiveControlOverrides(base)).toBe(false)

    expect(
      formatOptionsTriggerSummary(
        { ...base, reasoningEffort: "high", reasoningLabel: "High" },
        identityT as any
      )
    ).toBe("High")

    expect(
      formatOptionsTriggerSummary(
        {
          ...base,
          reasoningEffort: "high",
          reasoningLabel: "High",
          chatAppRecall: { mode: "custom", providers: ["telegram", "slack"] },
        },
        identityT as any
      )
    ).toBe("High · +2 chats")

    expect(
      formatOptionsTriggerSummary(
        { ...base, chatAppRecall: { mode: "all", providers: [] } },
        identityT as any
      )
    ).toBe("All chats")

    expect(
      hasActiveControlOverrides({ ...base, memoryRecallEnabled: false })
    ).toBe(true)
    expect(
      formatMobileControlsAttachSummary(
        {
          ...base,
          memoryRecallEnabled: false,
          reasoningEffort: "high",
          reasoningLabel: "High",
        },
        identityT as any
      )
    ).toBe("Memory off · High")
  })

  it("summarizes cross-Space chat recall accurately", () => {
    expect(
      formatChatAppRecallSummary(
        { mode: "none", providers: [] },
        [],
        identityT as any
      )
    ).toBe("None connected")
    expect(
      formatChatAppRecallSummary(
        { mode: "none", providers: [] },
        SAMPLE_CHAT_APPS,
        identityT as any
      )
    ).toBe("Off")
    expect(
      formatChatAppRecallSummary(
        { mode: "all", providers: [] },
        SAMPLE_CHAT_APPS,
        identityT as any
      )
    ).toBe("All")
    expect(
      formatChatAppRecallSummary(
        { mode: "custom", providers: ["telegram"] },
        SAMPLE_CHAT_APPS,
        identityT as any
      )
    ).toBe("1 active")
  })
})

describe("ComposerDesktopContextControls layout and interactions", () => {
  it("renders inline primary controls (Memory toggle, Model button) plus one progressive-disclosure Options menu", () => {
    const [memoryOn, setMemoryOn] = createSignal(true)
    const [reasoning, setReasoning] = createSignal<ReasoningEffort>("")
    const [chatAppRecall, setChatAppRecall] =
      createSignal<ChatAppRecallPreference>({
        mode: "none",
        providers: [],
      })
    const [optionsOpen, setOptionsOpen] = createSignal(false)
    const onOpenModelSwitch = vi.fn()
    const onToggleChatApp = vi.fn()

    const { container, getByTestId } = render(() => (
      <div class="composer-context-panel" data-platform="desktop">
        <ComposerDesktopContextControls
          isContextPanelVisible={() => true}
          isUploading={() => false}
          isModelSwitchOpen={() => false}
          isOptionsMenuOpen={optionsOpen}
          onOptionsMenuOpenChange={setOptionsOpen}
          onOptionsMenuEscape={vi.fn()}
          modelTriggerRef={vi.fn()}
          modelIcon={() => <span data-testid="model-icon" />}
          modelDisplayLabel={() => "Claude Sonnet 4"}
          modelAriaLabel={() => "Claude Sonnet 4, reasoning Auto"}
          switchModelKeyShortcuts={() => "Alt+M"}
          switchModelShortcutLabel={() => "⌥M"}
          onOpenModelSwitch={onOpenModelSwitch}
          fusionActive={() => false}
          availableReasoningLevels={() => SAMPLE_REASONING_LEVELS}
          currentReasoningEffort={reasoning}
          currentReasoningLabel={() =>
            reasoning() === "high"
              ? "High"
              : reasoning() === "medium"
                ? "Med"
                : "Auto"
          }
          onReasoningEffortChange={setReasoning}
          memoryRecallEnabled={memoryOn}
          memoryRecallOnHint="Automatic memory recall is on"
          memoryRecallOffHint="Automatic recall is off"
          onRecallEnabledChange={setMemoryOn}
          chatApps={() => SAMPLE_CHAT_APPS}
          chatAppRecall={chatAppRecall}
          onChatAppRecallChange={setChatAppRecall}
          onToggleChatApp={onToggleChatApp}
          onVibrateLight={vi.fn()}
        />
      </div>
    ))

    const memoryBtn = getByTestId("composer-desktop-memory-toggle")
    const modelBtn = getByTestId("composer-desktop-model-trigger")
    const optionsBtn = getByTestId("composer-desktop-options-trigger")
    const optionsMenu = getByTestId("composer-desktop-options-menu")

    // Structural snapshot of desktop primary controls and progressive-disclosure menu
    expect({
      primaryControls: [
        {
          testId: memoryBtn.getAttribute("data-testid"),
          text: memoryBtn.textContent,
          ariaPressed: memoryBtn.getAttribute("aria-pressed"),
        },
        {
          testId: modelBtn.getAttribute("data-testid"),
          text: modelBtn.textContent,
          ariaKeyShortcuts: modelBtn.getAttribute("aria-keyshortcuts"),
        },
        {
          testId: optionsBtn.getAttribute("data-testid"),
          text: optionsBtn.textContent,
          hasOverrides: optionsBtn.getAttribute("data-has-overrides"),
        },
      ],
      optionsMenuSections: Array.from(
        optionsMenu.querySelectorAll(".composer-context-menu-label")
      ).map((el) => el.textContent),
      submenuTrigger: getByTestId("composer-memory-spaces-subtrigger")
        .textContent,
      shortcutHint:
        within(optionsMenu).getByTestId("mock-shortcut").textContent,
    }).toMatchInlineSnapshot(`
      {
        "optionsMenuSections": [
          "Reasoning effort",
          "Memory",
          "Chats in other Spaces",
        ],
        "primaryControls": [
          {
            "ariaPressed": "true",
            "testId": "composer-desktop-memory-toggle",
            "text": "Memory",
          },
          {
            "ariaKeyShortcuts": "Alt+M",
            "testId": "composer-desktop-model-trigger",
            "text": "Claude Sonnet 4",
          },
          {
            "hasOverrides": null,
            "testId": "composer-desktop-options-trigger",
            "text": "",
          },
        ],
        "shortcutHint": "⌥M",
        "submenuTrigger": "Chats in other SpacesOff",
      }
    `)

    // 1-click inline Memory toggle works directly without opening a menu
    // and marks the desktop options trigger as having active overrides.
    fireEvent.click(memoryBtn)
    flush()
    expect(memoryOn()).toBe(false)
    expect(memoryBtn).toHaveAttribute("aria-pressed", "false")
    expect(memoryBtn).toHaveTextContent("Memory off")
    expect(optionsBtn).toHaveAttribute("data-has-overrides", "true")

    // 1-click inline Model button opens the picker directly
    fireEvent.click(modelBtn)
    expect(onOpenModelSwitch).toHaveBeenCalledOnce()

    // Changing reasoning from the single Options menu updates the quiet inline badge
    fireEvent.click(
      within(optionsMenu).getByRole("menuitemradio", { name: "High" })
    )
    flush()
    expect(reasoning()).toBe("high")
    expect(optionsBtn).toHaveAttribute("data-has-overrides", "true")
    expect(optionsBtn).toHaveTextContent("High")

    // An unsupported non-empty stored effort leaves no radio checked rather than
    // falsely marking Automatic, and clicking Automatic clears the stored override.
    setReasoning("xhigh")
    flush()
    const desktopAutoRadio = within(optionsMenu).getByRole("menuitemradio", {
      name: "Automatic",
    })
    const desktopHighRadio = within(optionsMenu).getByRole("menuitemradio", {
      name: "High",
    })
    expect(desktopAutoRadio).toHaveAttribute("aria-checked", "false")
    expect(desktopHighRadio).toHaveAttribute("aria-checked", "false")
    fireEvent.click(desktopAutoRadio)
    flush()
    expect(reasoning()).toBe("")
    expect(desktopAutoRadio).toHaveAttribute("aria-checked", "true")

    fireEvent.click(desktopHighRadio)
    flush()
    expect(reasoning()).toBe("high")

    // Re-enabling memory and choosing all connected chats via radio item reflects in summary
    fireEvent.click(memoryBtn)
    const allChatsRadio = within(optionsMenu).getByRole("menuitemradio", {
      name: "Use all connected chats",
    })
    fireEvent.click(allChatsRadio)
    flush()
    expect(chatAppRecall()).toEqual({ mode: "all", providers: [] })
    expect(allChatsRadio.closest('[role="radiogroup"]')).toHaveAttribute(
      "data-radio-value",
      "all"
    )
    expect(optionsBtn).toHaveTextContent("High · All chats")
    expect(container.querySelector(".composer-model-drawer-panel")).toBeNull()
  })
})

describe("ComposerMobilePrimaryControls + ComposerMobileControlsSheet", () => {
  it("renders a compact primary row and puts reasoning & memory progressive disclosure in a sheet", () => {
    const [sheetOpen, setSheetOpen] = createSignal(false)
    const [memoryOn, setMemoryOn] = createSignal(true)
    const [reasoning, setReasoning] = createSignal<ReasoningEffort>("")
    const [chatAppRecall, setChatAppRecall] =
      createSignal<ChatAppRecallPreference>({
        mode: "none",
        providers: [],
      })
    const onToggleModelPicker = vi.fn()
    const onOpenModelPicker = vi.fn()
    const onToggleChatApp = vi.fn((provider: string, enabled: boolean) => {
      setChatAppRecall(
        enabled
          ? { mode: "custom", providers: [provider] }
          : { mode: "none", providers: [] }
      )
    })

    const { getByTestId, queryByTestId } = render(() => (
      <div class="composer-context-deck" data-platform="mobile">
        <div class="composer-context-panel">
          <ComposerMobilePrimaryControls
            isContextPanelVisible={() => true}
            isUploading={() => false}
            isMobileModelPickerOpen={() => false}
            isMobileControlsSheetOpen={sheetOpen}
            modelTriggerRef={vi.fn()}
            controlsTriggerRef={vi.fn()}
            modelIcon={() => <span data-testid="model-icon" />}
            modelDisplayLabel={() => "Claude Sonnet 4"}
            modelAriaLabel={() => "Claude Sonnet 4, reasoning Auto"}
            switchModelKeyShortcuts={() => "Alt+M"}
            fusionActive={() => false}
            availableReasoningLevels={() => SAMPLE_REASONING_LEVELS}
            currentReasoningEffort={reasoning}
            currentReasoningLabel={() =>
              reasoning() === "high" ? "High" : "Auto"
            }
            memoryRecallEnabled={memoryOn}
            chatApps={() => SAMPLE_CHAT_APPS}
            chatAppRecall={chatAppRecall}
            onToggleModelPicker={onToggleModelPicker}
            onToggleControlsSheet={() => setSheetOpen((open) => !open)}
            onPreserveFocus={vi.fn()}
            onCompleteTap={() => true}
            onCancelTap={vi.fn()}
            onSwallowTapClick={vi.fn()}
          />
        </div>
        <ComposerMobileControlsSheet
          isOpen={sheetOpen}
          sheetRef={vi.fn()}
          onFocusIn={vi.fn()}
          onClose={() => setSheetOpen(false)}
          isUploading={() => false}
          modelIcon={() => <span data-testid="sheet-model-icon" />}
          modelDisplayLabel={() => "Claude Sonnet 4"}
          modelFullLabel={() => "Claude Sonnet 4"}
          onOpenModelPicker={onOpenModelPicker}
          fusionActive={() => false}
          availableReasoningLevels={() => SAMPLE_REASONING_LEVELS}
          currentReasoningEffort={reasoning}
          onReasoningEffortChange={setReasoning}
          memoryRecallEnabled={memoryOn}
          onRecallEnabledChange={setMemoryOn}
          chatApps={() => SAMPLE_CHAT_APPS}
          chatAppRecall={chatAppRecall}
          onChatAppRecallChange={setChatAppRecall}
          onToggleChatApp={onToggleChatApp}
        />
      </div>
    ))

    const modelBtn = getByTestId("composer-mobile-model-trigger")
    const controlsBtn = getByTestId("composer-mobile-controls-trigger")
    const sheet = getByTestId("composer-mobile-controls-sheet")

    // Compact primary row has only two controls and no override dot at defaults
    expect({
      primaryRow: [
        {
          testId: modelBtn.getAttribute("data-testid"),
          text: modelBtn.textContent,
          ariaControls: modelBtn.getAttribute("aria-controls"),
          ariaKeyShortcuts: modelBtn.getAttribute("aria-keyshortcuts"),
        },
        {
          testId: controlsBtn.getAttribute("data-testid"),
          ariaLabel: controlsBtn.getAttribute("aria-label"),
          ariaControls: controlsBtn.getAttribute("aria-controls"),
          hasDot: queryByTestId("composer-mobile-controls-dot") !== null,
        },
      ],
      sheetActiveInitially: sheet.getAttribute("data-active"),
    }).toMatchInlineSnapshot(`
      {
        "primaryRow": [
          {
            "ariaControls": "v2-composer-model-picker",
            "ariaKeyShortcuts": "Alt+M",
            "testId": "composer-mobile-model-trigger",
            "text": "Claude Sonnet 4",
          },
          {
            "ariaControls": "v2-composer-controls-sheet",
            "ariaLabel": "Model and memory controls",
            "hasDot": false,
            "testId": "composer-mobile-controls-trigger",
          },
        ],
        "sheetActiveInitially": "false",
      }
    `)

    // Open the mobile sheet
    fireEvent.click(controlsBtn)
    flush()
    expect(sheet).toHaveAttribute("data-active", "true")
    expect(controlsBtn).toHaveAttribute("aria-expanded", "true")

    // Chats in other Spaces starts collapsed inside the sheet
    const disclosure = getByTestId("composer-sheet-spaces-disclosure")
    expect(disclosure).toHaveAttribute("aria-expanded", "false")
    expect(queryByTestId("composer-sheet-spaces-panel")).toBeNull()

    // Reasoning radios expose a roving tab stop and support arrow-key navigation with wraparound
    const autoRadio = within(sheet).getByRole("radio", { name: "Automatic" })
    const lowRadio = within(sheet).getByRole("radio", { name: "Low" })
    const highRadio = within(sheet).getByRole("radio", { name: "High" })
    expect(autoRadio).toHaveAttribute("tabindex", "0")
    expect(lowRadio).toHaveAttribute("tabindex", "-1")
    expect(highRadio).toHaveAttribute("tabindex", "-1")

    autoRadio.focus()
    fireEvent.keyDown(autoRadio, { key: "ArrowUp" })
    flush()
    expect(reasoning()).toBe("high")
    expect(highRadio).toHaveFocus()
    expect(highRadio).toHaveAttribute("tabindex", "0")
    expect(autoRadio).toHaveAttribute("tabindex", "-1")
    expect(getByTestId("composer-mobile-controls-dot")).toBeInTheDocument()

    fireEvent.keyDown(highRadio, { key: "ArrowDown" })
    flush()
    expect(reasoning()).toBe("")
    expect(autoRadio).toHaveFocus()

    // Click selection still works too
    fireEvent.click(highRadio)
    flush()
    expect(reasoning()).toBe("high")
    expect(getByTestId("composer-mobile-controls-dot")).toBeInTheDocument()

    // Unavailable stored effort leaves no radio checked while keeping Automatic
    // tabbable (WAI-ARIA radio-group pattern) so keyboard users can still reach it,
    // and arrow navigation advances from that focused Automatic radio.
    setReasoning("xhigh")
    flush()
    expect(autoRadio).toHaveAttribute("aria-checked", "false")
    expect(autoRadio).toHaveAttribute("tabindex", "0")
    expect(highRadio).toHaveAttribute("aria-checked", "false")
    expect(highRadio).toHaveAttribute("tabindex", "-1")

    autoRadio.focus()
    fireEvent.keyDown(autoRadio, { key: "ArrowDown" })
    flush()
    expect(reasoning()).toBe("low")
    expect(lowRadio).toHaveFocus()
    expect(lowRadio).toHaveAttribute("aria-checked", "true")

    setReasoning("xhigh")
    flush()
    fireEvent.click(autoRadio)
    flush()
    expect(reasoning()).toBe("")
    expect(autoRadio).toHaveAttribute("aria-checked", "true")

    fireEvent.click(highRadio)
    flush()
    expect(reasoning()).toBe("high")

    // Toggle Automatic recall switch inside the sheet
    const memorySwitch = getByTestId("composer-sheet-memory-toggle")
    fireEvent.click(memorySwitch)
    flush()
    expect(memoryOn()).toBe(false)
    expect(memorySwitch).toHaveAttribute("aria-checked", "false")

    // Expand progressive disclosure for Chats in other Spaces
    fireEvent.click(disclosure)
    flush()
    expect(disclosure).toHaveAttribute("aria-expanded", "true")
    const spacesPanel = getByTestId("composer-sheet-spaces-panel")
    fireEvent.click(
      within(spacesPanel).getByRole("checkbox", { name: "Telegram" })
    )
    flush()
    expect(onToggleChatApp).toHaveBeenCalledWith("telegram", true)
    expect(chatAppRecall()).toEqual({ mode: "custom", providers: ["telegram"] })

    // Model row inside sheet hands off to full picker
    fireEvent.click(getByTestId("composer-sheet-choose-model"))
    expect(onOpenModelPicker).toHaveBeenCalledOnce()

    // Closing the sheet collapses the progressive disclosure for next open
    fireEvent.click(
      within(sheet).getByRole("button", {
        name: "Close model and memory controls",
      })
    )
    flush()
    expect(sheet).toHaveAttribute("data-active", "false")
    fireEvent.click(controlsBtn)
    flush()
    expect(getByTestId("composer-sheet-spaces-disclosure")).toHaveAttribute(
      "aria-expanded",
      "false"
    )
  })
})
