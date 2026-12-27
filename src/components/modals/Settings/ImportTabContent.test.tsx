import { strToU8, zipSync } from "fflate"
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

import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const passportMocks = vi.hoisted(() => ({
  listVendors: vi.fn(),
  uploadPassportImport: vi.fn(),
  getPassportJob: vi.fn(),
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
    uploadPassportImport: passportMocks.uploadPassportImport,
    getPassportJob: passportMocks.getPassportJob,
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

  it("keeps vendor diagnostics out of the retry message", async () => {
    passportMocks.listVendors.mockResolvedValue({
      err: new Error("INTERNAL debug vendor trace"),
    })
    render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    expect(
      await screen.findByText(/Import sources could not be loaded/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/debug vendor trace/)).toBeNull()
  })

  it("keeps a cancelled ChatGPT selection local", async () => {
    passportMocks.listVendors.mockResolvedValue({
      ok: [{ id: "chatgpt", label: "ChatGPT" }],
    })
    const { container } = render(() => (
      <TestRouter
        url="/?source=chatgpt"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    await screen.findByText(/Drop your ChatGPT/)
    const file = new File(
      [
        zipSync({
          "conversations.json": strToU8('[{"title":"Garden","mapping":{}}]'),
        }).slice(),
      ],
      "export.zip"
    )
    fireEvent.change(container.querySelector('input[type="file"][accept]')!, {
      target: { files: [file] },
    })
    await screen.findByText("export.zip")
    fireEvent.click(
      screen.getByRole("button", { name: "Choose conversations" })
    )
    fireEvent.click(await screen.findByRole("checkbox", { name: "Garden" }))
    await screen.findByText("1 of 1 selected")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await screen.findByText("Choose conversations")
    expect(passportMocks.uploadPassportImport).not.toHaveBeenCalled()
  })

  it("describes the paste field without promising a JSON file picker", async () => {
    render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    await screen.findByLabelText("Paste JSON")
    expect(screen.queryByText(/choose a \.json file/i)).toBeNull()
    expect(screen.getByText(/paste the contents/i).textContent).toContain(
      '"memories"'
    )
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

  const pasteAndPreview = async (text: string) => {
    render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    fireEvent.input(await screen.findByLabelText("Paste JSON"), {
      target: { value: text },
    })
    flush()
    const preview = screen.getByRole("button", { name: "Upload & preview" })
    preview.focus()
    // A click with no pointer count is what Enter and Space fire.
    fireEvent.click(preview, { detail: 0 })
    flush()
  }

  const failedJob = (error: string) => ({
    ok: {
      id: "job-failed",
      vendor: "paste",
      status: "error",
      error,
      counts: { memories: 0, sessions: 0, subjects: 0, flagged: 0 },
      sample: [],
      imported: 0,
      skipped: 0,
    },
  })

  it("explains malformed JSON beside the text without uploading it", async () => {
    await pasteAndPreview("{not json")

    const field = screen.getByLabelText<HTMLTextAreaElement>("Paste JSON")
    expect(screen.getByRole("alert")).toHaveTextContent(/This isn’t valid JSON/)
    expect(field).toHaveAccessibleDescription(/This isn’t valid JSON/)
    expect(field.value).toBe("{not json")
    expect(document.activeElement).toBe(field)
    expect(passportMocks.uploadPassportImport).not.toHaveBeenCalled()

    fireEvent.input(field, { target: { value: "{}" } })
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps focus and the pasted text through a failed preview", async () => {
    passportMocks.uploadPassportImport.mockResolvedValue(
      failedJob(
        "passport: parse failed: normalize paste: paste payload has no memories"
      )
    )
    await pasteAndPreview('{"memories":[]}')

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/couldn’t find memories in this JSON/)
    expect(alert).not.toHaveTextContent(/passport|normalize/)
    const retry = screen.getByRole("button", { name: "Try again" })
    await waitFor(() => expect(document.activeElement).toBe(retry))

    fireEvent.click(retry, { detail: 0 })
    flush()
    const field =
      await screen.findByLabelText<HTMLTextAreaElement>("Paste JSON")
    expect(field.value).toBe('{"memories":[]}')
    await waitFor(() => expect(document.activeElement).toBe(field))
  })

  it("moves focus to the source, not the text field, after a tap", async () => {
    passportMocks.uploadPassportImport.mockResolvedValue(
      failedJob("job timed out")
    )
    await pasteAndPreview('{"memories":[]}')
    expect(await screen.findByText("This import timed out.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }), {
      detail: 1,
    })
    flush()
    const source = await screen.findByRole("combobox", {
      name: "Import source",
    })
    await waitFor(() => expect(document.activeElement).toBe(source))
  })

  it("moves focus from the progress panel to the button when it fails", async () => {
    passportMocks.uploadPassportImport.mockResolvedValue({
      ok: { ...failedJob("").ok, status: "parsing" },
    })
    passportMocks.getPassportJob.mockResolvedValue(
      failedJob("open staged upload: s3 secret-bucket")
    )
    await pasteAndPreview('{"memories":[]}')
    const panel = (await screen.findByText("Parsing your export…")).closest(
      '[tabindex="-1"]'
    )
    await waitFor(() => expect(document.activeElement).toBe(panel))
    const retry = await screen.findByRole(
      "button",
      { name: "Try again" },
      { timeout: 4000 }
    )
    expect(screen.queryByText(/secret-bucket/)).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(retry))
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
  })

  it("stops passport job polling on 404 and skips ticks while hidden", async () => {
    vi.useFakeTimers()
    passportMocks.uploadPassportImport.mockResolvedValue({
      ok: {
        id: "job-404",
        vendor: "paste",
        status: "parsing",
        counts: { memories: 0, sessions: 0, subjects: 0, flagged: 0 },
        sample: [],
        imported: 0,
        skipped: 0,
      },
    })
    passportMocks.getPassportJob.mockResolvedValue({
      err: new DittoHTTPError(404, "HTTP 404: Passport job expired"),
    })

    render(() => (
      <TestRouter
        url="/"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    await vi.advanceTimersByTimeAsync(0)

    const textarea = screen.getByLabelText("Paste JSON")
    fireEvent.input(textarea, {
      target: { value: JSON.stringify({ vendor: "paste", memories: [] }) },
    })
    flush()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    })
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await vi.advanceTimersByTimeAsync(3_600)
    // While hidden, no polling requests should fire.
    expect(passportMocks.uploadPassportImport).toHaveBeenCalledTimes(1)
    expect(passportMocks.getPassportJob).not.toHaveBeenCalled()

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(0)
    flush()
    expect(passportMocks.getPassportJob).toHaveBeenCalledTimes(1)
    expect(screen.getByText("Import failed")).toBeInTheDocument()
    expect(screen.queryByText(/HTTP 404:/)).toBeNull()

    // Terminal 404 must stop the polling interval permanently.
    await vi.advanceTimersByTimeAsync(12_000)
    expect(passportMocks.getPassportJob).toHaveBeenCalledTimes(1)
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
