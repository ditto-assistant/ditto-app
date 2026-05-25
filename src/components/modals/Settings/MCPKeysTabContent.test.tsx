/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MCPKeysTabContent from "./MCPKeysTabContent"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  showConfirmationDialog: vi.fn(),
  createKey: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ClipboardCopy: Icon,
    ExternalLink: Icon,
    Key: Icon,
    Plus: Icon,
    Trash2: Icon,
  }
})

vi.mock("@/lib/brand-icons", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    SiClaude: Icon,
    SiCursor: Icon,
    SiGemini: Icon,
    SiOpenai: Icon,
    SiOpencode: Icon,
  }
})

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
  ANALYTICS_DOMAIN: "test",
}))

vi.mock("@/lib/mcpUrls", () => ({
  getCurrentMCPURL: () => "https://api.heyditto.ai/mcp",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useMCPKeys", () => ({
  getMCPKeyDisplayName: (name?: string) => name?.trim() || "Unnamed key",
  useMCPKeysList: () => ({
    isLoading: false,
    data: { keys: [] },
  }),
  useCreateMCPKey: () => ({
    isPending: false,
    mutateAsync: mocks.createKey,
  }),
  useRevokeMCPKey: () => ({
    mutate: vi.fn(),
  }),
}))

const renderTab = (props: { autoOpenCreate?: boolean } = {}) => {
  const queryClient = new QueryClient()
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <MCPKeysTabContent autoOpenCreate={props.autoOpenCreate} />
    </QueryClientProvider>
  ))
}

describe("MCPKeysTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createKey.mockResolvedValue({ key: "ditto_mcp_test_key" })
  })

  it("renders setup instructions expanded by default with Claude Code selected", () => {
    renderTab()

    // Setup card is visible without being toggled open.
    expect(screen.getByText("Setup Instructions")).toBeInTheDocument()

    // The active integration heading exists and matches the default tab.
    const headings = screen.getAllByText("Claude Code")
    expect(headings.length).toBeGreaterThan(0)

    // The default snippet should be Claude Code's `claude mcp add` command.
    const claudeCodeBlocks = Array.from(
      document.querySelectorAll("pre code")
    ).filter((el) =>
      (el.textContent ?? "").includes("claude mcp add --transport http ditto")
    )
    expect(claudeCodeBlocks.length).toBeGreaterThan(0)
  })

  it("collapses the API Keys card by default", () => {
    renderTab()

    expect(screen.getByText("Manage API Keys")).toBeInTheDocument()
    // Collapsed: "No API keys yet" empty state should not be rendered.
    expect(screen.queryByText(/No API keys yet/)).not.toBeInTheDocument()
  })

  it("expands the API Keys card when its header is clicked", () => {
    renderTab()

    fireEvent.click(screen.getByText("Manage API Keys"))

    expect(screen.getByText(/No API keys yet/)).toBeInTheDocument()
  })

  it("auto-expands the API Keys card when autoOpenCreate is true", () => {
    renderTab({ autoOpenCreate: true })

    // Create form should be open with its input visible.
    expect(screen.getByLabelText("API key name")).toBeInTheDocument()
  })

  it("renders the OAuth-first Codex CLI command and no shell export", () => {
    renderTab()

    // Switch to Codex CLI tab.
    fireEvent.click(screen.getByRole("button", { name: /Codex CLI/i }))

    const codeBlocks = document.querySelectorAll("pre code")
    const cliBlocks = Array.from(codeBlocks).filter((el) =>
      (el.textContent ?? "").startsWith("codex mcp add ditto")
    )
    expect(cliBlocks.length).toBeGreaterThan(0)
    const primaryCommand = cliBlocks[0].textContent ?? ""

    expect(primaryCommand).toContain("codex mcp add ditto --url")
    expect(primaryCommand).toContain("codex mcp login ditto")
    expect(primaryCommand).toContain("codex mcp list")
    expect(primaryCommand).not.toContain("export")
    expect(primaryCommand).not.toContain("--bearer-token-env-var")
  })

  it("shows the Authorization header in the Codex App primary view (no OAuth)", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: /Codex App/i }))

    // Codex App does not support OAuth — the bearer header is the primary flow,
    // rendered in the fields grid (outside the <details> advanced disclosure).
    const fieldsContainers = Array.from(
      document.querySelectorAll(".grid")
    ).filter((el) => (el.textContent ?? "").includes("Header key"))
    expect(fieldsContainers.length).toBeGreaterThan(0)

    // Ensure the Authorization label is NOT only inside the closed <details>.
    const details = document.querySelector("details")
    const detailsContainsKey = (details?.textContent ?? "").includes(
      "Header key"
    )
    expect(detailsContainsKey).toBe(false)
  })

  it("creates an API key inline with the provider's suggested name", async () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: /Codex App/i }))

    // CTA shows the suggested name (codex-app for the Codex App pane).
    const suggestedNameMatches = screen.getAllByText(/codex-app/)
    expect(suggestedNameMatches.length).toBeGreaterThan(0)

    // The visible "Create API key" button on the primary view triggers the
    // mutation with the integration's suggested name.
    const createBtns = screen.getAllByRole("button", {
      name: /Create API key/i,
    })
    fireEvent.click(createBtns[0])

    expect(mocks.createKey).toHaveBeenCalledWith("codex-app")
  })

  it("places integration tabs in OAuth-first order", () => {
    renderTab()

    const tabButtons = Array.from(document.querySelectorAll("button")).filter(
      (btn) =>
        [
          "Claude.ai",
          "Claude Code",
          "Claude Desktop",
          "Cursor",
          "Codex CLI",
          "Codex App",
          "Antigravity",
          "OpenCode CLI",
        ].some((label) => (btn.textContent ?? "").includes(label))
    )

    const labels = tabButtons.map((btn) => btn.textContent?.trim() ?? "")
    const expected = [
      "Claude.ai",
      "Claude Code",
      "Claude Desktop",
      "Cursor",
      "Codex CLI",
      "Codex App",
      "Antigravity",
      "OpenCode CLI",
    ]
    expect(labels).toEqual(expected)
  })
})
