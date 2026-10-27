import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import { render as renderSolid, screen } from "@solidjs/testing-library"

import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const passportMocks = vi.hoisted(() => ({
  listVendors: vi.fn(),
}))

const [activeGraph] = createSignal({
  alias: "main",
  kgID: "",
  status: "main" as const,
  label: "Main memory",
  canWrite: true,
  ready: true,
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => activeGraph,
  activeGraphTargetMatches: () => true,
}))

vi.mock("@/api/passport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passport")>()
  return {
    ...actual,
    listPassportVendors: passportMocks.listVendors,
  }
})

vi.mock("@/components/GraphSwitcher", () => ({
  default: () => <button type="button">Choose workspace</button>,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

vi.mock("@/hooks/useInsightReport", () => ({
  useInsightReport: () => ({
    report: () => null,
    generating: () => false,
    generate: vi.fn(),
  }),
}))

vi.mock("@/components/InsightReport", () => ({ default: () => null }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

import ImportTabContent from "./ImportTabContent"

describe("ImportTabContent layout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    passportMocks.listVendors.mockResolvedValue({
      ok: [{ id: "paste", label: "Paste into any LLM" }],
    })
  })

  it("uses flat Settings groups while preserving focused import controls", async () => {
    const { container } = render(() => (
      <TestRouter routes={[{ path: "*", component: ImportTabContent }]} />
    ))

    expect(
      await screen.findByRole("region", { name: "Import your memory" })
    ).toHaveClass("v2-settings-group")
    expect(
      screen.getByRole("region", { name: "What gets imported?" })
    ).toHaveClass("v2-settings-group")
    expect(container.querySelector('[data-slot="card"]')).toBeNull()

    expect(
      screen.getByRole("button", { name: "Choose workspace" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Copy export prompt" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Paste JSON")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Upload & preview" })
    ).toBeInTheDocument()
  })
})

function render(ui: () => JSX.Element) {
  return renderSolid(() => (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui()}
    </QueryClientProvider>
  ))
}
