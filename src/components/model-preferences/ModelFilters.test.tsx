import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { FilterValues, ModelFilterOptions } from "@/hooks/useAllServices"
import { ModelFilters } from "./ModelFilters"

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10 },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/lib/vendor-utils", () => ({
  getModelIcon: () => null,
}))

afterEach(cleanup)

const options: ModelFilterOptions = {
  providers: [
    { id: "meta", label: "Meta", count: 2 },
    { id: "meta-llama", label: "meta-llama", count: 8 },
  ],
  capabilities: [
    { id: "free", label: "Free", count: 2 },
    { id: "image", label: "Image input", count: 4 },
    { id: "audio", label: "Audio input", count: 3 },
    { id: "zero_data_retention", label: "Zero data retention", count: 5 },
    { id: "recommended", label: "Ditto picks", count: 2 },
    { id: "reasoning", label: "Reasoning", count: 6 },
    { id: "tools", label: "Tool calling", count: 4 },
  ],
  inputModalities: [
    { id: "image", label: "Image", count: 4 },
    { id: "audio", label: "Audio", count: 3 },
  ],
}

function renderFilters(
  orientation: "vertical" | "horizontal",
  hideRetention = false
) {
  const [filters, setFilters] = createSignal<FilterValues>({
    search: "",
    speed: null,
    pricing: null,
    imageSupport: false,
    audioSupport: false,
    zdrOnly: false,
    minContextLength: null,
    inputModality: null,
    releaseSort: "release_desc",
    catalogProvider: "openrouter",
    vendor: null,
    modelFamily: null,
    capability: null,
  })
  render(() => (
    <ModelFilters
      activeFilters={filters()}
      setActiveFilters={setFilters}
      filterType="prompt"
      groupedModels={{}}
      filterOptions={options}
      orientation={orientation}
      hideRetention={hideRetention}
    />
  ))
  flush()
  return filters
}

describe("model filter controls", () => {
  it.each(["vertical", "horizontal"] as const)(
    "leaves out only the retention filter when it can't be promised (%s)",
    (orientation) => {
      renderFilters(orientation, true)
      expect(
        screen.queryByRole("button", { name: /data retention/i })
      ).toBeNull()
      expect(screen.queryByText("Privacy")).toBeNull()
      expect(screen.queryByRole("group", { name: "Privacy" })).toBeNull()
      expect(screen.getByRole("button", { name: /free/i })).toBeVisible()
    }
  )

  it("combines canonical constraints without duplicated capability controls", () => {
    const filters = renderFilters("vertical")

    fireEvent.click(screen.getByRole("button", { name: "Free" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Image, 4 models" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Zero data retention" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Tool calling, 4 models" })
    )
    flush()

    expect(filters()).toMatchObject({
      pricing: "free",
      inputModality: "image",
      zdrOnly: true,
      capability: "tools",
      releaseSort: "release_desc",
    })
    expect(screen.getByRole("button", { name: "Free" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(
      screen.queryByRole("button", {
        name: /Image input|Audio input|Ditto picks/,
      })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /Newest|Oldest/ })).toBeNull()
  })

  it("keeps mobile provider controls distinct and preserves their server-side values", () => {
    const filters = renderFilters("horizontal")
    fireEvent.click(
      screen.getByRole("button", { name: "Show more model filters" })
    )
    flush()

    const llama = screen.getByRole("button", { name: "Meta Llama, 8 models" })
    fireEvent.click(llama)
    flush()
    expect(filters().vendor).toBe("meta-llama")
    expect(llama).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(screen.getByRole("button", { name: "Meta, 2 models" }))
    flush()
    expect(filters().vendor).toBe("meta")
    expect(llama).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(screen.getByRole("button", { name: "Meta, 2 models" }))
    flush()
    expect(filters().vendor).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Sort by newest|Sort by oldest/ })
    ).toBeNull()
  })
})
