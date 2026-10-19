import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import MCPClientReorgPreview from "./MCPClientReorgPreview"

const api = vi.hoisted(() => ({ preview: vi.fn() }))
vi.mock("@/api/mcpCleanup", () => ({ previewMCPClientReorg: api.preview }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "space-a",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/i18n", () => ({
  T: (props: { children: unknown }) => props.children,
  msg: (s: string) => s,
  useT: () => (s: string) => s,
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it("pages the preview in the selected Space and offers no apply action", async () => {
  api.preview
    .mockResolvedValueOnce({
      items: [
        {
          memoryId: "memory-a",
          title: "Old task",
          client: { name: "ChatGPT" },
          threadTitle: "Project A",
          reason: "Inferred from historical evidence",
        },
      ],
      nextCursor: "next-a",
      scanned: 4,
      applied: false,
    })
    .mockResolvedValueOnce({
      items: [],
      nextCursor: "",
      scanned: 1,
      applied: false,
    })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <MCPClientReorgPreview />
    </QueryClientProvider>
  ))
  expect(api.preview).not.toHaveBeenCalled()
  await fireEvent.click(
    screen.getByRole("button", { name: "Preview client organization" })
  )
  await screen.findByText("Old task")
  expect(api.preview).toHaveBeenCalledWith("space-a", "")
  expect(screen.queryByRole("button", { name: /apply|approve/i })).toBeNull()
  await fireEvent.click(
    await screen.findByRole("button", { name: "Continue preview" })
  )
  await waitFor(() =>
    expect(api.preview).toHaveBeenLastCalledWith("space-a", "next-a")
  )
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Preview client organization" })
    ).toBeDisabled()
  )
})
