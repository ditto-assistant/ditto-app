import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { groupIntoFamilies } from "@/lib/model-families"
import { FamilyCard } from "./FamilyCard"

vi.mock("./ModelDetailSheet", () => ({ ModelDetailSheet: () => null }))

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

afterEach(cleanup)

const callbacks = () => ({
  onSelectModel: vi.fn(),
  onSelectDefault: vi.fn(),
  onInaccessibleSelect: vi.fn(),
  onShowDetails: vi.fn(),
  onToggleStar: vi.fn(),
})

describe("FamilyCard", () => {
  it("keeps selection separate from details and favorites while exposing selection state", () => {
    const base = model("GPT-5.6 Luna", 1, 6)
    const family = groupIntoFamilies([base])[0]
    const handlers = callbacks()
    render(() => (
      <FamilyCard
        family={family}
        currentModelName={base.name}
        userTier={0}
        isPending={false}
        pendingModel={undefined}
        {...handlers}
      />
    ))
    flush()
    const select = screen.getByRole("button", { name: "Select GPT-5.6 Luna" })
    expect(select.tagName).toBe("BUTTON")
    expect(select).toHaveAttribute("aria-pressed", "true")
    expect(select.closest("[data-presentation]")).toHaveAttribute(
      "data-presentation",
      "card"
    )
    select.focus()
    expect(select).toHaveFocus()
    fireEvent.click(select)
    flush()
    expect(handlers.onSelectModel).toHaveBeenCalledWith(base.name)
    expect(handlers.onShowDetails).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(select.closest('[data-slot="popover-trigger"]')).toBeNull()
    const info = screen.getByRole("button", {
      name: "View details for GPT-5.6 Luna",
    })
    fireEvent.click(info)
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Add GPT-5.6 Luna to favorites" })
    )
    flush()
    expect(handlers.onSelectModel).toHaveBeenCalledTimes(1)
    expect(handlers.onShowDetails).toHaveBeenCalledWith(base, info)
    expect(handlers.onToggleStar).toHaveBeenCalledWith(base)
  })

  it("retains visible pricing and declared data policy without adding inert reasoning controls", () => {
    const base = {
      ...model("GPT-5.6 Luna", 1, 60),
      zeroDataRetentionSupported: true,
      hasCatalogPricing: true,
    }
    const family = groupIntoFamilies([base])[0]
    render(() => (
      <FamilyCard
        family={family}
        currentModelName={base.name}
        userTier={0}
        isPending={false}
        pendingModel={undefined}
        {...callbacks()}
      />
    ))
    flush()
    expect(screen.queryByText("OpenRouter")).not.toBeInTheDocument()
    expect(screen.getByText("No data retention")).toBeInTheDocument()
    expect(screen.getByText("$1/M in · $60/M out")).toBeInTheDocument()
    expect(screen.getByText("High cost")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "What is reasoning effort?" })
    ).not.toBeInTheDocument()
  })

  // A badge is a promise, so it follows the server and not the provider's name.
  it.each([
    ["engy", { zeroDataRetentionSupported: false }, []],
    ["chutes", { zeroDataRetentionSupported: false, tee: false }, []],
    ["chutes", { zeroDataRetentionSupported: true, tee: true }, ["TEE"]],
    // SayGM's own confidential models, not just Chutes'.
    ["gm", { zeroDataRetentionSupported: false, tee: true }, ["TEE"]],
    ["gm", { zeroDataRetentionSupported: false, tee: false }, []],
  ] as const)(
    "badges a %s model reported as %o with %j",
    (catalogProvider, reported, badges) => {
      const base = { ...model("Qwen 3.8", 1, 6), catalogProvider, ...reported }
      render(() => (
        <FamilyCard
          family={groupIntoFamilies([base])[0]}
          currentModelName={base.name}
          userTier={0}
          isPending={false}
          pendingModel={undefined}
          {...callbacks()}
        />
      ))
      flush()
      const shown = ["TEE", "No data retention"].filter((text) =>
        screen.queryByText(text)
      )
      expect(shown).toEqual(badges)
    }
  )

  it("retains variant/Pro selection and updates selected metadata reactively", () => {
    const luna = model("GPT-5.6 Luna", 1, 6)
    const pro = model("GPT-5.6 Luna Pro", 2, 12)
    const terra = model("GPT-5.6 Terra", 3, 18)
    const terraPro = model("GPT-5.6 Terra Pro", 6, 36)
    const family = groupIntoFamilies([luna, pro, terra, terraPro])[0]
    const [current, setCurrent] = createSignal(luna.name)
    const handlers = callbacks()
    render(() => (
      <FamilyCard
        family={family}
        currentModelName={current()}
        userTier={0}
        isPending={false}
        pendingModel={undefined}
        {...handlers}
      />
    ))
    flush()
    fireEvent.click(
      screen.getByRole("switch", { name: "Use GPT-5.6 Pro variants" })
    )
    flush()
    expect(handlers.onSelectModel).toHaveBeenLastCalledWith(pro.name)
    setCurrent(pro.name)
    flush()
    expect(
      screen.getAllByText("OpenAI").find((node) => node.tagName === "SPAN")
        ?.parentElement
    ).toHaveTextContent("OpenAILuna Pro")
    fireEvent.click(screen.getByRole("radio", { name: "GPT-5.6 Terra Pro" }))
    flush()
    expect(handlers.onSelectModel).toHaveBeenLastCalledWith(terraPro.name)
    expect(
      screen.getByRole("button", { name: "View details for GPT-5.6 Luna Pro" })
    ).toBeInTheDocument()
    expect(screen.getByText("$2/M in · $12/M out")).toBeInTheDocument()
  })

  it("keeps inaccessible direct model choices behind the existing access handler", () => {
    const restricted = {
      ...model("Private model", 1, 6),
      minimumTier: 5,
      openrouterName: "",
      characterClass: "direct",
      catalogProvider: "openai" as const,
    }
    const family = groupIntoFamilies([restricted])[0]
    const handlers = callbacks()
    render(() => (
      <FamilyCard
        family={family}
        currentModelName={undefined}
        userTier={0}
        isPending={false}
        pendingModel={undefined}
        {...handlers}
      />
    ))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Select Private model" })
    )
    flush()
    expect(handlers.onInaccessibleSelect).toHaveBeenCalledTimes(1)
    expect(handlers.onSelectDefault).not.toHaveBeenCalled()
    expect(screen.getByText("API key")).toBeInTheDocument()
  })

  it("explains access for a fully locked multi-variant family without blocking the existing access action", () => {
    const restricted = [
      model("GPT-5.6 Luna", 1, 6),
      model("GPT-5.6 Terra", 2, 12),
    ].map((flavor) => ({
      ...flavor,
      minimumTier: 5,
      openrouterName: "",
      characterClass: "direct",
      catalogProvider: "openai" as const,
    }))
    const family = groupIntoFamilies(restricted)[0]
    const handlers = callbacks()
    render(() => (
      <FamilyCard
        family={family}
        currentModelName={undefined}
        userTier={0}
        isPending={false}
        pendingModel={undefined}
        {...handlers}
      />
    ))
    flush()

    expect(screen.getAllByRole("radio")).toHaveLength(2)
    expect(screen.getByText("API key")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Select GPT-5.6" }))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: "GPT-5.6 Luna" }))
    flush()
    expect(handlers.onInaccessibleSelect).toHaveBeenCalledTimes(2)
    expect(handlers.onSelectDefault).not.toHaveBeenCalled()
    expect(handlers.onSelectModel).not.toHaveBeenCalled()
  })
})
