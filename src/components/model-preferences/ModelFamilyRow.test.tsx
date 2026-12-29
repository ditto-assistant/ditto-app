import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { groupIntoFamilies } from "@/lib/model-families"
import { ModelDetails } from "./ModelDetails"
import { getBestAccessibleFlavor, ModelFamilyRow } from "./ModelFamilyRow"

const { getModelIcon } = vi.hoisted(() => ({
  getModelIcon: vi.fn((..._args: unknown[]) => null),
}))
vi.mock("@/lib/vendor-utils", () => ({ getModelIcon }))

const rowProps = {
  currentModelName: undefined,
  recommendedModelName: undefined,
  userTier: 0,
  isModelAccessible: () => true,
  isPending: false,
  pendingModel: undefined,
  justSelected: null,
  fusionEnabled: false,
  isInFusion: () => false,
  reasoningEffort: "",
  isStarred: () => false,
  onToggleStar: () => undefined,
  onReasoningChange: () => undefined,
  onSelectPill: () => undefined,
  onLongPress: () => undefined,
}

function model(
  displayName: string,
  inputCost: number,
  outputCost: number
): LLMModel {
  const name = displayName.toLowerCase().replaceAll(" ", "-")
  return {
    name,
    openrouterName: `openai/${name}`,
    displayName,
    description: "Test model",
    version: "OpenRouter",
    provider: "openai",
    modelFamily: "openai",
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: 0,
    costPerMillionInputTokens: inputCost,
    costPerMillionOutputTokens: outputCost,
    maxReasoningLevel: 3,
  }
}

describe("ModelFamilyRow", () => {
  afterEach(cleanup)

  it("passes the model id so Auto gets the Ditto Router mark, not its base vendor's", () => {
    getModelIcon.mockClear()
    const auto = { ...model("GPT-6 Luna", 1, 6), name: "ditto/auto" }
    const family = groupIntoFamilies([auto])[0]
    render(() => <ModelFamilyRow {...rowProps} family={family} />)
    flush()
    expect(getModelIcon).toHaveBeenCalledWith(
      "GPT-6 Luna",
      "openai",
      "text-foreground",
      "ditto/auto"
    )
  })

  it.each([true, false])(
    "shows no privacy badge while Fusion is on (retention flag %s)",
    (zeroDataRetentionSupported) => {
      const row = { ...model("Some Model", 1, 6), zeroDataRetentionSupported }
      render(() => (
        <ModelFamilyRow
          {...rowProps}
          fusionEnabled
          family={groupIntoFamilies([row])[0]}
        />
      ))
      flush()
      expect(screen.queryByText("No data retention")).toBeNull()
      expect(screen.queryByText("May keep prompts")).toBeNull()
    }
  )

  const KEPT = "Not used for training, but prompts may be kept"
  const TERMS = "Provider may retain or train on prompts"
  const RUNS_IN_TEE = "Runs in a Trusted Execution Environment"
  const OTHERS = ["gm", "chutes", "engy", "instant", "google-ai"] as const
  const ROUTED = ["openrouter", "openai", "anthropic"] as const
  const FLAGS = [true, false, undefined] as const
  // provider, retention flag, tee, privacy badge, headline in the details
  it.each([
    ...[...ROUTED, ...OTHERS].flatMap((id) =>
      FLAGS.map((flag) => [id, flag, true, "TEE", RUNS_IN_TEE] as const)
    ),
    ...([false, undefined] as const).flatMap((tee) => [
      ...ROUTED.flatMap((id) => [
        [id, true, tee, "No data retention", "Zero Data Retention"] as const,
        [id, false, tee, "May keep prompts", KEPT] as const,
        [id, undefined, tee, null, "Not used for training"] as const,
      ]),
      ...OTHERS.flatMap((id) => [
        [id, true, tee, "No data retention", "Zero Data Retention"] as const,
        [id, false, tee, "May keep prompts", TERMS] as const,
        [id, undefined, tee, null, "Data policy unavailable"] as const,
      ]),
    ]),
  ])(
    "%s with retention flag %s and TEE %s shows %s beside %s",
    (catalogProvider, zeroDataRetentionSupported, tee, badge, headline) => {
      const row: LLMModel = {
        ...model("Some Model", 1, 6),
        name: `${catalogProvider}/some-model` as LLMModel["name"],
        openrouterName: undefined,
        catalogProvider,
        zeroDataRetentionSupported,
        tee,
      }
      render(() => (
        <>
          <ModelFamilyRow {...rowProps} family={groupIntoFamilies([row])[0]} />
          <ModelDetails model={row} isOpen onClose={() => undefined} />
        </>
      ))
      flush()
      const shown = ["TEE", "No data retention", "May keep prompts"].filter(
        (label) => screen.queryByText(label)
      )
      expect(shown).toEqual(badge ? [badge] : [])
      const headlines = [
        RUNS_IN_TEE,
        "Zero Data Retention",
        KEPT,
        "Not used for training",
        TERMS,
        "Data policy unavailable",
      ].filter((text) => screen.queryByText(text))
      expect(headlines).toEqual([headline])
    }
  )

  it.each([false, true])(
    "uses the displayed variant for the main action with Fusion %s",
    (fusion) => {
      const selected = model("GPT-5.6 Luna", 1, 6)
      const family = groupIntoFamilies([
        selected,
        model("GPT-5.6 Sol", 3, 18),
      ])[0]
      const onSelectPill = vi.fn()
      render(() => (
        <ModelFamilyRow
          {...rowProps}
          family={family}
          currentModelName={selected.name}
          fusionEnabled={fusion}
          isInFusion={(value) => value.name === selected.name}
          onSelectPill={onSelectPill}
        />
      ))
      flush()
      const trigger = screen.getByRole(fusion ? "checkbox" : "button", {
        // The accessible name matches the visible title: the exact variant.
        name: fusion
          ? "Remove GPT-5.6 Luna from fusion"
          : "Select GPT-5.6 Luna",
      })
      expect(trigger).toHaveTextContent("Luna")
      fireEvent.click(trigger)
      flush()
      expect(onSelectPill).toHaveBeenCalledWith(selected.name)
    }
  )

  it("moves focus and selection through variants using radio keyboard controls", () => {
    const family = groupIntoFamilies([
      model("GPT-5.6 Luna", 1, 6),
      model("GPT-5.6 Terra", 2, 12),
      model("GPT-5.6 Sol", 3, 18),
    ])[0]
    const [current, setCurrent] = createSignal(family.flavors[0].name)
    render(() => (
      <ModelFamilyRow
        {...rowProps}
        family={family}
        currentModelName={current()}
        onSelectPill={setCurrent}
      />
    ))
    flush()
    const radios = within(screen.getByRole("radiogroup")).getAllByRole("radio")
    radios[0].focus()
    for (const [key, index] of [
      ["ArrowRight", 1],
      ["End", 2],
      ["ArrowDown", 0],
      ["ArrowLeft", 2],
      ["Home", 0],
    ] as const) {
      fireEvent.keyDown(document.activeElement!, { key })
      flush()
      expect(radios[index]).toHaveFocus()
      expect(radios[index]).toHaveAttribute("aria-checked", "true")
      expect(radios.filter((radio) => radio.tabIndex === 0)).toEqual([
        radios[index],
      ])
    }
  })

  it("disables selection and reasoning without mislabeling tier access", () => {
    const selected = model("GPT-5.6 Luna", 1, 6)
    const select = vi.fn(),
      reason = vi.fn()
    render(() => (
      <ModelFamilyRow
        {...rowProps}
        family={groupIntoFamilies([selected])[0]}
        currentModelName={selected.name}
        disabled
        onSelectPill={select}
        onReasoningChange={reason}
      />
    ))
    flush()
    const family = screen.getByRole("button", { name: "Select GPT-5.6 Luna" })
    expect(family).toBeDisabled()
    fireEvent.click(family)
    flush()
    const effort = within(
      screen.getByRole("group", { name: "Reasoning effort" })
    )
    expect(effort.getByRole("button", { name: "Med" })).toBeDisabled()
    fireEvent.click(effort.getByRole("button", { name: "Med" }))
    flush()
    expect(select).not.toHaveBeenCalled()
    expect(reason).not.toHaveBeenCalled()
  })

  it("offers explicit Auto reasoning without clearing a repeated effort selection", () => {
    const selected = model("GPT-5.6 Luna", 1, 6)
    const [effort, setEffort] = createSignal("medium")
    render(() => (
      <ModelFamilyRow
        {...rowProps}
        family={groupIntoFamilies([selected])[0]}
        currentModelName={selected.name}
        reasoningEffort={effort()}
        onReasoningChange={setEffort}
      />
    ))
    flush()
    const group = within(
      screen.getByRole("group", { name: "Reasoning effort" })
    )
    fireEvent.click(group.getByRole("button", { name: "Med" }))
    flush()
    expect(effort()).toBe("medium")
    fireEvent.click(group.getByRole("button", { name: "Auto" }))
    flush()
    expect(effort()).toBe("")
    expect(group.getByRole("button", { name: "Auto" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(group.getByRole("button", { name: "Med" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  })

  it("compares any variant without selecting it and permits removing it when comparison is full", async () => {
    const selected = {
      ...model("GPT-5.6 Luna", 1, 6),
      contextLength: 128000,
      attachableImageCount: 2,
    }
    const [compared, setCompared] = createSignal<string[]>([])
    const [full, setFull] = createSignal(true)
    const compare = vi.fn((value: LLMModel) =>
      setCompared((items) =>
        items.includes(value.name)
          ? items.filter((name) => name !== value.name)
          : [...items, value.name]
      )
    )
    const onSelectPill = vi.fn()
    const details = vi.fn()
    const { container } = render(() => (
      <ModelFamilyRow
        {...rowProps}
        family={groupIntoFamilies([selected, model("GPT-5.6 Sol", 3, 18)])[0]}
        currentModelName={selected.name}
        onToggleCompare={compare}
        isCompared={(value) => compared().includes(value.name)}
        comparisonFull={full()}
        onShowDetails={details}
        onSelectPill={onSelectPill}
      />
    ))
    const button = screen.getByRole("button", {
      name: "Compare variants of GPT-5.6",
    })
    const openMenu = () => {
      if (button.getAttribute("aria-expanded") === "true") return
      fireEvent.pointerDown(button, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.pointerUp(button, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.click(button)
      flush()
    }
    const choose = (name: string) => {
      const item = screen.getByRole("menuitem", { name })
      fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.click(item)
      flush()
    }
    openMenu()
    expect(
      screen.getByRole("menuitem", { name: "GPT-5.6 Sol" })
    ).toHaveAttribute("data-disabled")
    fireEvent.keyDown(button, { key: "Escape" })
    flush()
    setFull(false)
    flush()
    openMenu()
    choose("GPT-5.6 Sol")
    expect(compare).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "GPT-5.6 Sol" })
    )
    expect(onSelectPill).not.toHaveBeenCalled()
    setFull(true)
    flush()
    openMenu()
    expect(
      screen.getByRole("menuitem", { name: "GPT-5.6 Luna" })
    ).toHaveAttribute("data-disabled")
    choose("GPT-5.6 Sol")
    expect(compared()).toEqual([])
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
    flush()
    const info = screen.getByRole("button", {
      name: "View details for GPT-5.6 Luna",
    })
    fireEvent.click(info)
    flush()
    expect(details).toHaveBeenCalledWith(selected, info)
    expect(
      container.querySelector(".model-family-provider-icon svg")
    ).not.toBeNull()
    expect(screen.getByText("128K context")).toBeVisible()
    expect(screen.getByText("Images")).toBeVisible()
    expect(screen.getByText("Tools")).toBeVisible()
    expect(screen.queryByText("OpenRouter")).not.toBeInTheDocument()
  })

  it("marks keyboard-highlighted rows independently of selected rows", () => {
    const family = groupIntoFamilies([model("GPT-5.6 Luna", 1, 6)])[0]
    const { container } = render(() => (
      <ModelFamilyRow
        family={family}
        keyboardHighlighted
        currentModelName={undefined}
        recommendedModelName={undefined}
        userTier={0}
        isModelAccessible={() => true}
        isPending={false}
        pendingModel={undefined}
        justSelected={null}
        fusionEnabled={false}
        isInFusion={() => false}
        reasoningEffort=""
        isStarred={() => false}
        onToggleStar={() => undefined}
        onReasoningChange={() => undefined}
        onSelectPill={() => undefined}
        onSelectDefault={() => undefined}
        onLongPress={() => undefined}
      />
    ))

    expect(container.firstElementChild).toHaveAttribute(
      "data-keyboard-highlighted",
      "true"
    )
    expect(container.firstElementChild).not.toHaveAttribute("data-selected")
    expect(
      screen.getByRole("button", { name: "Select GPT-5.6 Luna" })
    ).toHaveAttribute("aria-pressed", "false")
  })

  it("names the exact model in use, as the composer chip does", () => {
    const luna = {
      ...model("GPT-5.6 Luna", 1, 6),
      modelFamilyDisplayName: "GPT-5.6",
    }
    const family = groupIntoFamilies([luna])[0]
    const [current, setCurrent] = createSignal<string | undefined>(luna.name)
    const { container } = render(() => (
      <ModelFamilyRow
        {...rowProps}
        family={family}
        currentModelName={current()}
        onSelectDefault={() => undefined}
      />
    ))
    const title = () => container.querySelector(".model-family-name")
    expect(title()).toHaveTextContent(/^GPT-5\.6 Luna$/)
    setCurrent(undefined)
    flush()
    expect(title()).toHaveTextContent(/^GPT-5\.6$/)
  })

  it("renders price-sorted base variants and maps them through Pro mode", () => {
    const family = groupIntoFamilies([
      model("GPT-5.6 Sol", 3, 18),
      model("GPT-5.6 Sol Pro", 6, 36),
      model("GPT-5.6 Terra", 2, 12),
      model("GPT-5.6 Terra Pro", 4, 24),
      model("GPT-5.6 Luna", 1, 6),
      model("GPT-5.6 Luna Pro", 2, 12),
    ])[0]
    const onSelectPill = vi.fn()

    expect(getBestAccessibleFlavor(family, 0, () => true).displayName).toBe(
      "GPT-5.6 Sol"
    )

    render(() => (
      <ModelFamilyRow
        family={family}
        currentModelName="gpt-5.6-luna-pro"
        recommendedModelName={undefined}
        userTier={0}
        isModelAccessible={() => true}
        isPending={false}
        pendingModel={undefined}
        justSelected={null}
        fusionEnabled={false}
        isInFusion={() => false}
        reasoningEffort="medium"
        isStarred={() => false}
        onToggleStar={() => undefined}
        onReasoningChange={() => undefined}
        onSelectPill={onSelectPill}
        onSelectDefault={() => undefined}
        onLongPress={() => undefined}
      />
    ))
    flush()

    expect(
      screen.getAllByRole("radio").map((radio) => radio.textContent)
    ).toEqual(["Luna", "Terra", "Sol"])
    expect(
      screen.getByRole("switch", { name: "Use GPT-5.6 Pro variants" })
    ).toHaveAttribute("aria-checked", "true")
    expect(
      screen.getAllByRole("button", { name: "What is reasoning effort?" })
    ).toHaveLength(1)
    expect(document.querySelector("button button")).toBeNull()

    fireEvent.click(screen.getByRole("radio", { name: "GPT-5.6 Terra Pro" }))
    flush()
    expect(onSelectPill).toHaveBeenLastCalledWith("gpt-5.6-terra-pro")

    fireEvent.click(
      screen.getByRole("switch", { name: "Use GPT-5.6 Pro variants" })
    )
    flush()
    expect(onSelectPill).toHaveBeenLastCalledWith("gpt-5.6-luna")
  })
})
