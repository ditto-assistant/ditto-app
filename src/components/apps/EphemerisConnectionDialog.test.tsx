import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { EphemerisConnectionDialog } from "./EphemerisConnectionDialog"
import { ephemerisRequest } from "./ephemeris"

const state = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  refresh: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "fixture-user" }) }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    isSuccess: true,
    isFetched: true,
    isError: false,
    error: null,
    get data() {
      return { servers: state.servers }
    },
  }),
}))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useRefreshConnections: () => state.refresh,
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => state.error(...args),
}))
vi.mock("@/api/mcpServers", () => ({
  createMCPServer: (...args: unknown[]) => state.create(...args),
  updateMCPServer: (...args: unknown[]) => state.update(...args),
  deleteMCPServer: (...args: unknown[]) => state.remove(...args),
  validateEphemerisConnection: (...args: unknown[]) => state.validate(...args),
}))

function fixture(): MCPServer {
  return {
    ...ephemerisRequest("pc_live_saved_secret"),
    id: "saved",
    user_id: "fixture-user",
    created_at: new Date(),
    updated_at: new Date(),
  }
}
function mount() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <EphemerisConnectionDialog open={true} onOpenChange={() => {}} />
    </QueryClientProvider>
  ))
}
afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  state.servers = []
  state.create.mockResolvedValue({ ok: { id: "new" } })
  state.update.mockResolvedValue({ ok: { id: "saved" } })
  state.remove.mockResolvedValue({ ok: { success: true } })
  state.validate.mockResolvedValue({ ok: { connected: true } })
})
describe("Ephemeris key setup", () => {
  it("saves a bearer key, validates the account, clears the form and refreshes templates", async () => {
    mount()
    const input = screen.getByLabelText("Ephemeris API key") as HTMLInputElement
    expect(input.type).toBe("password")
    fireEvent.input(input, { target: { value: "pc_live_new" } })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.validate).toHaveBeenCalledWith("new"))
    expect(state.create).toHaveBeenCalledWith(ephemerisRequest("pc_live_new"))
    expect(input.value).toBe("")
    await waitFor(() => expect(state.refresh).toHaveBeenCalled())
    expect(state.error).not.toHaveBeenCalled()
  })
  it("rotates the existing managed connection without displaying its saved key", async () => {
    state.servers = [fixture()]
    mount()
    const input = (await screen.findByLabelText(
      "Replacement API key"
    )) as HTMLInputElement
    expect(input.value).toBe("")
    expect(document.body.textContent).not.toContain("pc_live_saved_secret")
    fireEvent.input(input, { target: { value: "pc_live_rotated" } })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.validate).toHaveBeenCalledWith("saved"))
    expect(state.update).toHaveBeenCalledWith(
      "saved",
      ephemerisRequest("pc_live_rotated")
    )
    expect(state.create).not.toHaveBeenCalled()
  })
  it("deletes the saved connection and refreshes readiness", async () => {
    state.servers = [fixture()]
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Ephemeris" })
    )
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith("saved"))
    await waitFor(() => expect(state.refresh).toHaveBeenCalled())
    expect(state.validate).not.toHaveBeenCalled()
  })
  it("does not claim successful validation or retry a rejected key", async () => {
    state.servers = [fixture()]
    state.validate.mockResolvedValue({
      err: new Error("provider-private-sentinel"),
    })
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Validate saved key" })
    )
    await waitFor(() => expect(state.error).toHaveBeenCalledTimes(1))
    expect(state.validate).toHaveBeenCalledTimes(1)
    expect(
      screen.queryByText("API key validated. Forecasting tools are available.")
    ).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain("provider-private-sentinel")
  })
})
