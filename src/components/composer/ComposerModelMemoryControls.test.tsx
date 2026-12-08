import { cleanup, fireEvent, render, within } from "@solidjs/testing-library"
import { createContext, createSignal, flush, omit, useContext } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type ChatAppRecallOption,
  ComposerDesktopInlineModelControl,
  ComposerMobileControlsSheet,
  ComposerMobileInlineModelTrigger,
  type ComposerReasoningLevel,
  formatAgentMemorySettingsSummary,
  formatChatAppRecallSummary,
  formatInlineModelChipLabel,
  hasInlineModelOverrides,
} from "./ComposerModelMemoryControls"
import { AgentMemorySettingsFields } from "@/components/agents/AgentMemorySettingsFields"
import {
  type AgentMemorySettings,
  DEFAULT_AGENT_MEMORY_SETTINGS,
} from "@/lib/memorySourcePreferences"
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

vi.mock("@/components/ui/switch", () => ({
  Switch: (props: {
    checked?: boolean
    disabled?: boolean
    "aria-label"?: string
    onChange?: (next: boolean) => void
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={props["aria-label"]}
      aria-checked={props.checked ? "true" : "false"}
      disabled={props.disabled}
      onClick={() => props.onChange?.(!props.checked)}
    />
  ),
}))

const identityT = (template: string, vars?: Record<string, unknown>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    String(vars?.[key] ?? "")
  )

const SAMPLE_CHAT_APPS: ChatAppRecallOption[] = [
  { provider: "telegram", label: "Telegram", logoKey: "telegram" },
  { provider: "slack", label: "Slack", logoKey: "slack" },
]

const SAMPLE_REASONING_LEVELS: ComposerReasoningLevel[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Med" },
  { value: "high", label: "High" },
]

afterEach(() => {
  cleanup()
})

describe("ComposerModelMemoryControls Option C helpers", () => {
  it("keeps the inline model chip quiet at defaults and surfaces active overrides", () => {
    const base = {
      modelDisplayLabel: "Claude Sonnet 4",
      reasoningEffort: "" as ReasoningEffort,
      reasoningLabel: "Auto",
      hasReasoningLevels: true,
      fusionActive: false,
      memoryRecallEnabled: true,
    }
    expect(formatInlineModelChipLabel(base)).toBe("Claude Sonnet 4")
    expect(hasInlineModelOverrides(base)).toBe(false)

    expect(
      formatInlineModelChipLabel({
        ...base,
        reasoningEffort: "high",
        reasoningLabel: "High",
      })
    ).toBe("Claude Sonnet 4 · High")
    expect(
      hasInlineModelOverrides({
        ...base,
        reasoningEffort: "high",
        reasoningLabel: "High",
      })
    ).toBe(true)
    expect(
      hasInlineModelOverrides({ ...base, memoryRecallEnabled: false })
    ).toBe(true)
  })

  it("summarizes per-agent memory and cross-Space chat recall accurately", () => {
    expect(
      formatChatAppRecallSummary(
        { mode: "none", providers: [] },
        [],
        identityT as any
      )
    ).toBe("None connected")
    expect(
      formatAgentMemorySettingsSummary(
        DEFAULT_AGENT_MEMORY_SETTINGS,
        identityT as any
      )
    ).toBe("Recall on")
    expect(
      formatAgentMemorySettingsSummary(
        {
          automaticRecall: false,
          chatAppRecall: { mode: "all", providers: [] },
        },
        identityT as any
      )
    ).toBe("Recall off")
    expect(
      formatAgentMemorySettingsSummary(
        {
          automaticRecall: true,
          chatAppRecall: { mode: "custom", providers: ["slack", "telegram"] },
        },
        identityT as any
      )
    ).toBe("Recall on · 2 apps")
  })
})

describe("ComposerDesktopInlineModelControl (Option C single-row pill)", () => {
  it("renders a single inline Model chip with no Memory button and one clean popover", () => {
    const [reasoning, setReasoning] = createSignal<ReasoningEffort>("")
    const [agentMemory, setAgentMemory] = createSignal<AgentMemorySettings>(
      DEFAULT_AGENT_MEMORY_SETTINGS
    )
    const [menuOpen, setMenuOpen] = createSignal(false)
    const onOpenModelSwitch = vi.fn()
    const onOpenAgentMemorySettings = vi.fn()

    const { getByTestId, queryByTestId } = render(() => (
      <div class="composer-trailing-group" data-platform="desktop">
        <ComposerDesktopInlineModelControl
          isUploading={() => false}
          isMenuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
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
          agentMemorySettings={agentMemory}
          onOpenAgentMemorySettings={onOpenAgentMemorySettings}
          onVibrateLight={vi.fn()}
        />
      </div>
    ))

    const modelBtn = getByTestId("composer-desktop-model-trigger")
    const menu = getByTestId("composer-desktop-options-menu")

    // No standalone Memory button in the composer pill
    expect(queryByTestId("composer-desktop-memory-toggle")).toBeNull()
    expect(queryByTestId("composer-desktop-memory-off-dot")).toBeNull()

    expect({
      trigger: {
        testId: modelBtn.getAttribute("data-testid"),
        text: modelBtn.textContent,
        ariaKeyShortcuts: modelBtn.getAttribute("aria-keyshortcuts"),
        hasOverrides: modelBtn.getAttribute("data-has-overrides"),
      },
      menuItems: Array.from(menu.querySelectorAll('[role="menuitem"]')).map(
        (el) => el.textContent
      ),
      reasoningRadios: Array.from(
        menu.querySelectorAll('[role="menuitemradio"]')
      ).map((el) => el.textContent),
      shortcutHint: within(menu).getByTestId("mock-shortcut").textContent,
    }).toMatchInlineSnapshot(`
      {
        "menuItems": [
          "Choose model⌥M",
          "Agent memory & appsRecall on",
        ],
        "reasoningRadios": [
          "Automatic",
          "Low",
          "Med",
          "High",
        ],
        "shortcutHint": "⌥M",
        "trigger": {
          "ariaKeyShortcuts": "Alt+M",
          "hasOverrides": null,
          "testId": "composer-desktop-model-trigger",
          "text": "Claude Sonnet 4",
        },
      }
    `)

    // Selecting reasoning updates the inline chip suffix
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "High" }))
    flush()
    expect(reasoning()).toBe("high")
    expect(modelBtn).toHaveAttribute("data-has-overrides", "true")
    expect(modelBtn).toHaveTextContent("Claude Sonnet 4 · High")

    // Unsupported non-empty stored effort does not falsely mark Automatic checked
    setReasoning("xhigh")
    flush()
    const autoRadio = within(menu).getByRole("menuitemradio", {
      name: "Automatic",
    })
    const highRadio = within(menu).getByRole("menuitemradio", { name: "High" })
    expect(autoRadio).toHaveAttribute("aria-checked", "false")
    expect(highRadio).toHaveAttribute("aria-checked", "false")
    fireEvent.click(autoRadio)
    flush()
    expect(reasoning()).toBe("")
    expect(autoRadio).toHaveAttribute("aria-checked", "true")

    // When agent's recall is off, chip surfaces a subtle warning dot
    setAgentMemory({
      automaticRecall: false,
      chatAppRecall: { mode: "none", providers: [] },
    })
    flush()
    expect(getByTestId("composer-desktop-memory-off-dot")).toBeInTheDocument()
    expect(modelBtn).toHaveAttribute("data-memory-off", "true")

    // Choose model and Agent memory & apps handoffs fire cleanly
    fireEvent.click(getByTestId("composer-options-choose-model"))
    expect(onOpenModelSwitch).toHaveBeenCalledOnce()

    fireEvent.click(getByTestId("composer-options-agent-memory-link"))
    expect(onOpenAgentMemorySettings).toHaveBeenCalledOnce()
  })
})

describe("ComposerMobileInlineModelTrigger + ComposerMobileControlsSheet", () => {
  it("renders a single compact inline model icon trigger and opens an anchored Model & reasoning sheet", () => {
    const [sheetOpen, setSheetOpen] = createSignal(false)
    const [reasoning, setReasoning] = createSignal<ReasoningEffort>("")
    const [agentMemory, setAgentMemory] = createSignal<AgentMemorySettings>(
      DEFAULT_AGENT_MEMORY_SETTINGS
    )
    const onOpenModelPicker = vi.fn()
    const onOpenAgentMemorySettings = vi.fn()

    const { getByTestId, queryByTestId } = render(() => (
      <div data-platform="mobile">
        <ComposerMobileInlineModelTrigger
          isUploading={() => false}
          isControlsSheetOpen={sheetOpen}
          triggerRef={vi.fn()}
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
          agentMemorySettings={agentMemory}
          onToggleControlsSheet={() => setSheetOpen((open) => !open)}
          onVibrateLight={vi.fn()}
        />
        <ComposerMobileControlsSheet
          isOpen={sheetOpen}
          sheetRef={vi.fn()}
          onFocusIn={vi.fn()}
          onClose={() => setSheetOpen(false)}
          isUploading={() => false}
          modelIcon={() => <span data-testid="sheet-model-icon" />}
          modelDisplayLabel={() => "Claude Sonnet 4"}
          modelFullLabel={() => "Anthropic · Claude Sonnet 4"}
          onOpenModelPicker={onOpenModelPicker}
          fusionActive={() => false}
          availableReasoningLevels={() => SAMPLE_REASONING_LEVELS}
          currentReasoningEffort={reasoning}
          onReasoningEffortChange={setReasoning}
          agentMemorySettings={agentMemory}
          onOpenAgentMemorySettings={onOpenAgentMemorySettings}
        />
      </div>
    ))

    const modelBtn = getByTestId("composer-mobile-model-trigger")
    const sheet = getByTestId("composer-mobile-controls-sheet")

    expect({
      trigger: {
        testId: modelBtn.getAttribute("data-testid"),
        ariaControls: modelBtn.getAttribute("aria-controls"),
        ariaKeyShortcuts: modelBtn.getAttribute("aria-keyshortcuts"),
        hasDot: queryByTestId("composer-mobile-controls-dot") !== null,
      },
      sheetActiveInitially: sheet.getAttribute("data-active"),
    }).toMatchInlineSnapshot(`
      {
        "sheetActiveInitially": "false",
        "trigger": {
          "ariaControls": "v2-composer-controls-sheet",
          "ariaKeyShortcuts": "Alt+M",
          "hasDot": false,
          "testId": "composer-mobile-model-trigger",
        },
      }
    `)

    fireEvent.click(modelBtn)
    flush()
    expect(sheet).toHaveAttribute("data-active", "true")
    expect(modelBtn).toHaveAttribute("aria-expanded", "true")

    // Reasoning radios expose roving tabIndex & arrow-key navigation
    const autoRadio = within(sheet).getByRole("radio", { name: "Automatic" })
    const lowRadio = within(sheet).getByRole("radio", { name: "Low" })
    const highRadio = within(sheet).getByRole("radio", { name: "High" })
    expect(autoRadio).toHaveAttribute("tabindex", "0")
    expect(highRadio).toHaveAttribute("tabindex", "-1")

    autoRadio.focus()
    fireEvent.keyDown(autoRadio, { key: "ArrowUp" })
    flush()
    expect(reasoning()).toBe("high")
    expect(highRadio).toHaveFocus()
    expect(getByTestId("composer-mobile-controls-dot")).toBeInTheDocument()

    // Unavailable stored effort leaves no radio checked, keeps Automatic tabbable,
    // and advances cleanly from Automatic on ArrowDown.
    setReasoning("xhigh")
    flush()
    expect(autoRadio).toHaveAttribute("aria-checked", "false")
    expect(autoRadio).toHaveAttribute("tabindex", "0")
    autoRadio.focus()
    fireEvent.keyDown(autoRadio, { key: "ArrowDown" })
    flush()
    expect(reasoning()).toBe("low")
    expect(lowRadio).toHaveFocus()

    // Agent memory link closes sheet and hands off to agent settings
    setAgentMemory({
      automaticRecall: false,
      chatAppRecall: { mode: "none", providers: [] },
    })
    flush()
    expect(getByTestId("composer-sheet-agent-memory-link")).toHaveTextContent(
      "Recall off"
    )
    fireEvent.click(getByTestId("composer-sheet-agent-memory-link"))
    flush()
    expect(sheet).toHaveAttribute("data-active", "false")
    expect(onOpenAgentMemorySettings).toHaveBeenCalledOnce()

    // Model row hands off to full picker
    fireEvent.click(modelBtn)
    flush()
    fireEvent.click(getByTestId("composer-sheet-choose-model"))
    expect(onOpenModelPicker).toHaveBeenCalledOnce()
  })
})

describe("AgentMemorySettingsFields (per-agent Customize & Settings UI)", () => {
  it("toggles automatic recall and connected app context per agent", () => {
    const [value, setValue] = createSignal<AgentMemorySettings>(
      DEFAULT_AGENT_MEMORY_SETTINGS
    )

    const { getByRole } = render(() => (
      <AgentMemorySettingsFields
        idPrefix="test-agent"
        value={value}
        onChange={setValue}
        chatApps={() => SAMPLE_CHAT_APPS}
      />
    ))

    const recallSwitch = getByRole("switch", {
      name: "Automatic memory recall",
    })
    expect(recallSwitch).toHaveAttribute("aria-checked", "true")

    const telegramBox = getByRole("checkbox", { name: "Telegram" })
    fireEvent.click(telegramBox)
    flush()
    expect(value()).toEqual({
      automaticRecall: true,
      chatAppRecall: { mode: "custom", providers: ["telegram"] },
    })

    fireEvent.click(getByRole("radio", { name: "Use all connected chats" }))
    flush()
    expect(value().chatAppRecall).toEqual({ mode: "all", providers: [] })

    fireEvent.click(recallSwitch)
    flush()
    expect(value().automaticRecall).toBe(false)
    expect(telegramBox).toBeDisabled()
  })
})
