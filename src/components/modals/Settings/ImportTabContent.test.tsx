import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import {
  fireEvent,
  render as renderSolid,
  screen,
  waitFor,
} from "@solidjs/testing-library"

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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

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

  it("offers a single Claude picker accepting JSON exports and Code transcripts", async () => {
    passportMocks.listVendors.mockResolvedValue({
      ok: [
        { id: "paste", label: "Paste into any LLM" },
        { id: "claude", label: "Claude export (.zip)" },
        { id: "claude_code", label: "Claude Code transcript (.jsonl)" },
      ],
    })
    const { container } = render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    const option = await screen.findByRole("option", {
      name: "Claude / Claude Code",
    })
    expect(
      screen.queryByRole("option", { name: /Claude Code transcript/ })
    ).toBeNull()
    const select = option.closest("select")!
    fireEvent.change(select, { target: { value: "claude" } })
    await waitFor(() => expect(select.value).toBe("claude"))
    await screen.findByText(/Drop your Claude export/)
    const fileInput = container.querySelector<HTMLInputElement>(
      'input[type="file"][accept]'
    )!
    expect(fileInput.accept.split(",")).toEqual(
      expect.arrayContaining([".json", ".jsonl", ".zip"])
    )
    expect(screen.getByText(/Drop your Claude export/)).toBeInTheDocument()
  })

  it("restores an old Claude Code link as the unified Claude importer", async () => {
    passportMocks.listVendors.mockResolvedValue({
      ok: [
        { id: "claude", label: "Claude export" },
        { id: "claude_code", label: "Claude Code transcript" },
      ],
    })
    render(() => (
      <TestRouter
        url="/?source=claude_code"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    await screen.findByRole("option", { name: "Claude / Claude Code" })
    expect(
      (
        screen.getByRole("combobox", {
          name: "Import source",
        }) as HTMLSelectElement
      ).value
    ).toBe("claude")
    expect(
      await screen.findByText(/Drop your Claude export/)
    ).toBeInTheDocument()
  })

  it("uses flat Settings groups while preserving focused import controls", async () => {
    const { container } = render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))

    expect(
      await screen.findByRole("region", { name: "Import your memory" })
    ).toHaveClass("settings-group")
    expect(
      screen.getByRole("region", { name: "What gets imported?" })
    ).toHaveClass("settings-group")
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
