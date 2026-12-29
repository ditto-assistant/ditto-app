import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  noRemoteSessionCapabilities,
  type RemoteSessionGrant,
} from "@/api/remoteSessionAccess"
import type {
  RemoteSessionController,
  RemoteSessionScope,
} from "@/hooks/useRemoteSession"
import RemoteSessionAccessDialog from "./RemoteSessionAccessDialog"

const mocks = vi.hoisted(() => ({
  grant: vi.fn(),
  revoke: vi.fn(),
  success: vi.fn(),
  notify: vi.fn(),
  searchTerm: (() => "") as () => string,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: (...args: unknown[]) => mocks.success(...args) },
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notify(...args),
}))
vi.mock("@/hooks/useFriends", () => ({
  useUserSearch: (term: () => string) => {
    mocks.searchTerm = term
    return {
      data: [
        {
          uid: "immutable-omar",
          username: "omarzanji",
          firstName: "Omar",
          lastName: "Zanji",
        },
        {
          uid: "immutable-other",
          username: "another",
          firstName: "Another",
          lastName: "Person",
        },
        { uid: "", username: "stranger", firstName: "", lastName: "" },
        { uid: "ref:x", username: "stranger-2", firstName: "", lastName: "" },
      ],
      dataUpdatedAt: 1,
      status: "success",
      fetchStatus: "idle",
      isPending: false,
      isError: false,
    }
  },
}))

function mount(
  grants: RemoteSessionGrant[] = [],
  canManage = true,
  loading = false
) {
  const initial: RemoteSessionScope = {
    threadId: "visible-session",
    graphKgId: "app_team",
    controlId: "native-alias",
    user: { uid: "owner" } as User,
    accountVersion: 1,
    generation: 1,
  }
  const [scope, setScope] = createSignal(initial)
  const [open, setOpen] = createSignal(true)
  const remote = {
    scope,
    isCurrent: (captured: RemoteSessionScope) => scope() === captured,
    accessOpen: open,
    setAccessOpen: setOpen,
    control: () => ({
      capabilities: {
        ...noRemoteSessionCapabilities,
        canManageAccess: canManage,
      },
    }),
    grants: () => grants,
    grantsQuery: { isPending: loading, isError: false, refetch: vi.fn() },
    pending: () => false,
    grant: (uid: string) => mocks.grant(uid),
    revoke: (uid: string) => mocks.revoke(uid),
  } as unknown as RemoteSessionController
  render(() => (
    <RemoteSessionAccessDialog
      remote={remote}
      sessionTitle="One exact session"
    />
  ))
  return { setScope, scope }
}
beforeEach(() => {
  mocks.grant.mockReset().mockResolvedValue(undefined)
  mocks.revoke.mockReset().mockResolvedValue(undefined)
  mocks.success.mockReset()
  mocks.notify.mockReset()
})
afterEach(cleanup)

it("grants the selected immutable UID after showing the exact session and terminal trust", async () => {
  mount()
  expect(screen.getByRole("dialog").textContent).toContain("One exact session")
  expect(screen.getByRole("dialog").textContent).toContain(
    "native permission dialogs"
  )
  fireEvent.input(screen.getByLabelText("Add a person"), {
    target: { value: "omar" },
  })
  flush()
  fireEvent.click(screen.getByRole("radio", { name: /Omar Zanji/ }))
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Grant trusted control" }))
  flush()
  await waitFor(() =>
    expect(mocks.grant).toHaveBeenCalledWith("immutable-omar")
  )
  await waitFor(() => expect(mocks.success).toHaveBeenCalled())
  expect(mocks.grant).not.toHaveBeenCalledWith("omarzanji")
})

it("offers nobody the server gave no UID for", () => {
  mount()
  fireEvent.input(screen.getByLabelText("Add a person"), {
    target: { value: "stranger" },
  })
  flush()
  expect(screen.getAllByRole("radio")).toHaveLength(2)
  expect(screen.queryByRole("radio", { name: /stranger/ })).toBeNull()
})

it("revokes the exact grantee UID rather than a display name", async () => {
  mount([
    {
      id: "grant",
      action: "remote_session.control",
      granteeUid: "immutable-omar",
      username: "omarzanji",
      displayName: "Omar Zanji",
      createdAt: "2026-10-29T00:00:00Z",
    },
  ])
  fireEvent.click(
    screen.getByRole("button", { name: "Revoke access for omarzanji" })
  )
  flush()
  await waitFor(() =>
    expect(mocks.revoke).toHaveBeenCalledWith("immutable-omar")
  )
})

it("clears a prior selection on scope change and ignores a late grant completion", async () => {
  let complete!: () => void
  mocks.grant.mockReturnValue(
    new Promise<void>((resolve) => {
      complete = resolve
    })
  )
  const h = mount()
  fireEvent.input(screen.getByLabelText("Add a person"), {
    target: { value: "omar" },
  })
  flush()
  fireEvent.click(screen.getByRole("radio", { name: /Omar Zanji/ }))
  flush()
  fireEvent.click(screen.getByRole("button", { name: "Grant trusted control" }))
  flush()
  await waitFor(() => expect(mocks.grant).toHaveBeenCalledTimes(1))
  h.setScope({ ...h.scope(), threadId: "different-session", generation: 2 })
  flush()
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Add a person") as HTMLInputElement).value
    ).toBe("")
  )
  expect(
    (
      screen.getByRole("button", {
        name: "Grant trusted control",
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true)
  complete()
  await Promise.resolve()
  await Promise.resolve()
  expect(mocks.success).not.toHaveBeenCalled()
})

it("does not open management or user search without the owner capability", () => {
  mount([], false)
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(mocks.searchTerm()).toBe("")
  expect(mocks.grant).not.toHaveBeenCalled()
})

it("keeps Grant disabled until the current access list is loaded", () => {
  mount([], true, true)
  fireEvent.input(screen.getByLabelText("Add a person"), {
    target: { value: "omar" },
  })
  flush()
  fireEvent.click(screen.getByRole("radio", { name: /Omar Zanji/ }))
  flush()
  const grant = screen.getByRole("button", {
    name: "Grant trusted control",
  }) as HTMLButtonElement
  expect(grant.disabled).toBe(true)
  fireEvent.click(grant)
  flush()
  expect(mocks.grant).not.toHaveBeenCalled()
})

it("exposes one native radio group with one selected recipient", () => {
  mount()
  fireEvent.input(screen.getByLabelText("Add a person"), {
    target: { value: "om" },
  })
  flush()
  expect(screen.getByRole("group", { name: "Search results" })).toBeTruthy()
  const omar = screen.getByRole("radio", {
    name: /Omar Zanji/,
  }) as HTMLInputElement
  const other = screen.getByRole("radio", {
    name: /Another Person/,
  }) as HTMLInputElement
  expect(omar.name).toBe(other.name)
  fireEvent.click(omar)
  flush()
  expect(omar.checked).toBe(true)
  fireEvent.click(other)
  flush()
  expect(other.checked).toBe(true)
  expect(omar.checked).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "Grant trusted control" }))
  flush()
  expect(mocks.grant).toHaveBeenCalledWith("immutable-other")
})
