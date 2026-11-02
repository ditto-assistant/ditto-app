import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useCodeModePreference } from "./useCodeModePreference"
import { useGitHubToolPreferences } from "./useGitHubToolPreferences"

const state = vi.hoisted(() => ({
  uid: "a",
  revision: (() => 0) as () => number,
  fetch: vi.fn<() => Promise<unknown>>(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return state.uid ? { uid: state.uid } : undefined
    },
  }),
}))
vi.mock("@/lib/useDittoQuery", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useDittoQuery: () =>
      useQuery(() => {
        state.revision()
        return {
          queryKey: ["user", state.uid],
          queryFn: state.fetch,
          staleTime: Infinity,
          retry: false,
        }
      }),
  }
})
vi.mock("@/api/userPreferences", () => ({ updateUserPreferences: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let client: QueryClient
afterEach(() => {
  cleanup()
  client.clear()
})
describe("Apps tool preference query resets", () => {
  it("retains saved switch values, focus and parent through pending then applies fresh scoped preferences", async () => {
    client = new QueryClient()
    const [revision, setRevision] = createSignal(0)
    state.revision = revision
    state.uid = "a"
    let resolve!: (profile: unknown) => void
    state.fetch.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    client.setQueryData(["user", "a"], {
      preferences: {
        tools: { codeMode: true, githubTools: false, githubReadOnly: true },
      },
    })
    const View = () => {
      const code = useCodeModePreference()
      const github = useGitHubToolPreferences()
      return (
        <div>
          <input
            aria-label="Code Mode"
            type="checkbox"
            checked={code.codeMode()}
            disabled={code.isPending()}
          />
          <input
            aria-label="GitHub tools"
            type="checkbox"
            checked={github.githubTools()}
            disabled={github.isPending()}
          />
          <input
            aria-label="GitHub read only"
            type="checkbox"
            checked={github.githubReadOnly()}
            disabled={github.isPending()}
          />
        </div>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p>Suspended</p>}>
          <View />
        </Loading>
      </QueryClientProvider>
    ))
    const code = screen.getByLabelText("Code Mode")
    const github = screen.getByLabelText("GitHub tools")
    const readOnly = screen.getByLabelText("GitHub read only")
    flush()
    expect(code).toBeChecked()
    flush()
    expect(github).not.toBeChecked()
    flush()
    expect(readOnly).toBeChecked()
    readOnly.focus()
    void client.resetQueries({ queryKey: ["user", "a"], exact: true })
    await waitFor(() => {
      flush()
      expect(client.getQueryState(["user", "a"])).toMatchObject({
        status: "pending",
        fetchStatus: "fetching",
      })
      flush()
      expect(screen.queryByText("Suspended")).toBeNull()
      flush()
      expect(screen.getByLabelText("Code Mode")).toBe(code)
      flush()
      expect(code).toBeChecked()
      flush()
      expect(github).not.toBeChecked()
      flush()
      expect(readOnly).toBeChecked()
      flush()
      expect(readOnly).not.toBeDisabled()
      flush()
      expect(document.activeElement).toBe(readOnly)
    })
    resolve({
      preferences: {
        tools: { codeMode: false, githubTools: true, githubReadOnly: false },
      },
    })
    await waitFor(() =>
      expect(client.getQueryState(["user", "a"])?.status).toBe("success")
    )
    await waitFor(() => {
      flush()
      expect(code).not.toBeChecked()
      flush()
      expect(github).toBeChecked()
      flush()
      expect(readOnly).not.toBeChecked()
      flush()
      expect(document.activeElement).toBe(readOnly)
    })
    client.setQueryData(
      ["user", "a"],
      {
        preferences: {
          tools: { codeMode: true, githubTools: false, githubReadOnly: true },
        },
      },
      { updatedAt: Date.now() + 1 }
    )
    await waitFor(() => expect(code).toBeChecked())
    state.uid = "b"
    setRevision(1)
    flush()
    await waitFor(() => {
      flush()
      expect(code).not.toBeChecked()
      flush()
      expect(github).toBeChecked()
      flush()
      expect(readOnly).not.toBeChecked()
    })
    client.setQueryData(["user", "b"], {
      preferences: {
        tools: { codeMode: true, githubTools: false, githubReadOnly: true },
      },
    })
    await waitFor(() => expect(code).toBeChecked())
    client.setQueryData(
      ["user", "b"],
      { preferences: { tools: {} } },
      { updatedAt: Date.now() + 2 }
    )
    await waitFor(() => {
      flush()
      expect(code).not.toBeChecked()
      flush()
      expect(github).toBeChecked()
      flush()
      expect(readOnly).not.toBeChecked()
    })
  })
})
