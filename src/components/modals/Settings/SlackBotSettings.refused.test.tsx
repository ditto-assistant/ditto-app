import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { SlackBotPanel } from "./AppsTabContent"

const REASON =
  "Nothing was saved: the Slack bot can't use these tools: made_up. Remove them or pick others from the tool list."

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  patches: [] as Array<Record<string, unknown>>,
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({ data: undefined, isPending: true }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: () => ({ data: undefined, isPending: true }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/fetch", async (original) => ({
  ...(await original<typeof import("@/lib/fetch")>()),
  fetchWithDittoHeaders: vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") {
      return Response.json({
        connected: true,
        installs: [
          {
            id: "install-1",
            provider: "slack",
            teamId: "T1",
            teamName: "Acme",
            status: "active",
            settings: {},
          },
        ],
      })
    }
    mocks.patches.push(JSON.parse(String(init.body)).settings)
    return Response.json(
      { status: 400, code: "workflow_invalid", message: REASON, ref: "r1" },
      { status: 400 }
    )
  }),
}))
afterEach(cleanup)

it("says why Slack settings were refused and puts the setting back", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const { container } = render(() => (
    <QueryClientProvider client={client}>
      <SlackBotPanel />
    </QueryClientProvider>
  ))
  const select = (id: string) =>
    waitFor(() => {
      const el = container.querySelector<HTMLSelectElement>(`select#${id}`)
      if (!el || el.disabled) throw new Error(`${id} is not ready`)
      return el
    })

  fireEvent.change(await select("slack-codemode-install-1"), {
    target: { value: "off" },
  })
  await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(REASON))
  expect(mocks.patches).toEqual([{ codeMode: "off" }])

  await waitFor(async () =>
    expect((await select("slack-codemode-install-1")).value).toBe("auto")
  )
})
