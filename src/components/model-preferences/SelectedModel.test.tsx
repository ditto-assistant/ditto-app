import { flush } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { SelectedModel } from "./SelectedModel"

const state = vi.hoisted(() => ({
  model: () => undefined as LLMModel | undefined,
  pending: (): boolean => false,
  fusionEnabled: (): boolean => false,
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: { mainModel: "example" },
    get isPending() {
      return state.pending()
    },
  }),
}))
vi.mock("@/hooks/useModelDetails", () => ({
  useLLMModelDetails: () => ({
    isPending: false,
    isError: false,
    get data() {
      return state.model()
    },
  }),
}))
vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => state.fusionEnabled(),
    count: () => 2,
  }),
}))
vi.mock("./ModelDetails", () => ({
  ModelDetails: (props: { fusionEnabled?: boolean }) => (
    <i data-testid="details">{String(props.fusionEnabled)}</i>
  ),
}))

describe("SelectedModel", () => {
  beforeEach(() => {
    state.model = () =>
      ({
        name: "example",
        displayName: "Example model",
        provider: "openai",
        attachableImageCount: 3,
      }) as LLMModel
    state.pending = () => false
    state.fusionEnabled = () => false
  })
  afterEach(cleanup)

  it("keeps stored Fusion visible while billing is pending, then matches resolved manual-model permission", () => {
    state.fusionEnabled = () => true
    const [allowed, setAllowed] = createSignal<boolean | undefined>(undefined)
    render(() => <SelectedModel manualModelsAllowed={allowed()} />)
    flush()
    expect(screen.getByText("Fusion")).toBeVisible()
    setAllowed(false)
    flush()
    expect(screen.queryByText("Fusion")).not.toBeInTheDocument()
    expect(screen.getByText("Example model")).toBeVisible()
    // Several models still answer, so the details can't state one model's policy.
    expect(screen.getByTestId("details")).toHaveTextContent("true")
    expect(state.fusionEnabled()).toBe(true)
    setAllowed(true)
    flush()
    expect(screen.getByText("Fusion")).toBeVisible()
  })
  it("shows the image attachment limit without requiring hover", () => {
    const [model, setModel] = createSignal(state.model())
    state.model = model
    render(() => <SelectedModel />)
    flush()

    expect(screen.getByText("Image input")).toBeVisible()
    expect(screen.getByText("x3")).toBeVisible()
    setModel({ ...model()!, attachableImageCount: 8 })
    flush()
    expect(screen.getByText("x8")).toBeVisible()
    setModel({ ...model()!, attachableImageCount: 0 })
    flush()
    expect(screen.queryByText("Image input")).not.toBeInTheDocument()
  })

  it("keeps the current model and details available while showing visible switching status", () => {
    const [pending, setPending] = createSignal(false)
    state.pending = pending
    render(() => <SelectedModel />)
    flush()
    const details = screen.getByRole("button", {
      name: "Current model details",
    })

    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    setPending(true)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Switching...")
    expect(screen.getByRole("status")).toBeVisible()
    expect(screen.getByText("Example model")).toBeVisible()
    expect(screen.getByRole("button", { name: "Current model details" })).toBe(
      details
    )
    setPending(false)
    flush()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})
