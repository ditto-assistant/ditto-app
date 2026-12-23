import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import type { DittoAccountSession } from "@/lib/firebase"
import {
  sidebarAccountRows,
  SidebarAccountSwitcher,
} from "./SidebarAccountSwitcher"

const personal: DittoAccountSession = {
  id: "personal-session",
  uid: "personal",
  email: "peyton@example.com",
  displayName: "Peyton Spencer",
  photoURL: null,
  lastActiveAt: 2,
  profile: { name: "Peyton Spencer", handle: "futuretrees", avatarURL: null },
}
const work: DittoAccountSession = {
  id: "work-session",
  uid: "work",
  email: "peyton@work.example",
  displayName: null,
  photoURL: null,
  lastActiveAt: 1,
  profile: {
    name: "Peyton at Work",
    handle: "peyton-work",
    avatarURL: "https://cdn.example/work.png",
  },
}

const mocks = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  addAccount: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  notifyError: vi.fn(),
  rememberAccountProfile: vi.fn(),
  setActive: undefined as undefined | ((id: string) => void),
  accounts: [] as unknown[],
  active: "",
}))

vi.mock("@/hooks/useAuth", async () => {
  const { createSignal } = await import("solid-js")
  return {
    useAuth: () => {
      const [active, setActive] = createSignal(mocks.active)
      mocks.setActive = setActive
      return {
        user: () => ({ uid: "personal", email: personal.email }),
        accountSessions: () => mocks.accounts,
        activeAccountID: active,
        switchAccount: mocks.switchAccount,
        addAccount: mocks.addAccount,
      }
    },
  }
})
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isPending: true, isError: false, data: undefined }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/firebase", () => ({
  rememberAccountProfile: mocks.rememberAccountProfile,
}))

/** Kobalte menus select on pointer up, not on click. */
const choose = async (item: HTMLElement) => {
  await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
  flush()
  await fireEvent.click(item)
  flush()
}

function Harness(props: { onNavigate?: () => void }) {
  const [open, setOpen] = createSignal(true)
  return (
    <DropdownMenu modal={false} open={open()} onOpenChange={setOpen}>
      <DropdownMenuTrigger>Account menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <SidebarAccountSwitcher
          active={{
            name: "Peyton Spencer",
            detail: "@futuretrees",
            avatarURL: undefined,
          }}
          onClose={() => setOpen(false)}
          onNavigate={props.onNavigate}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.accounts = [personal, work]
  mocks.active = personal.id
  mocks.switchAccount.mockImplementation(async (id: string) => {
    mocks.setActive?.(id)
  })
  mocks.addAccount.mockResolvedValue(undefined)
})
afterEach(() => cleanup())

describe("sidebarAccountRows", () => {
  const active = {
    name: "Live Name",
    detail: "@live",
    avatarURL: "https://cdn.example/live.png",
  }

  it("uses the live profile for the active account and the recorded one for the rest", () => {
    const rows = sidebarAccountRows({
      accounts: [personal, work],
      activeAccountID: personal.id,
      active,
      fallbackName: "Ditto account",
    })
    expect(rows).toEqual([
      {
        id: personal.id,
        name: "Live Name",
        detail: "@live",
        avatarURL: "https://cdn.example/live.png",
        initials: "LN",
      },
      {
        id: work.id,
        name: "Peyton at Work",
        detail: "@peyton-work",
        avatarURL: "https://cdn.example/work.png",
        initials: "PA",
      },
    ])
  })

  it("shows an address only when it tells several accounts apart (DITTO-1795)", () => {
    const unrecorded = { ...work, profile: undefined }
    const two = sidebarAccountRows({
      accounts: [personal, unrecorded],
      activeAccountID: personal.id,
      active: { name: "Peyton Spencer", detail: "", avatarURL: undefined },
      fallbackName: "Ditto account",
    })
    // No handle recorded: the address is what tells the two apart.
    expect(two[0].detail).toBe("peyton@example.com")
    expect(two[1]).toMatchObject({
      name: "peyton",
      detail: "peyton@work.example",
    })

    const alone = sidebarAccountRows({
      accounts: [personal],
      activeAccountID: personal.id,
      active: { name: "Peyton Spencer", detail: "", avatarURL: undefined },
      fallbackName: "Ditto account",
    })
    expect(alone[0].detail).toBe("")
  })
})

describe("SidebarAccountSwitcher", () => {
  it("lists every signed-in account with the active one checked", () => {
    render(() => <Harness />)
    const current = screen.getByRole("menuitemradio", {
      name: "Peyton Spencer, current account",
    })
    const other = screen.getByRole("menuitemradio", {
      name: "Switch to Peyton at Work, @peyton-work",
    })
    expect(current).toHaveAttribute("aria-checked", "true")
    expect(other).toHaveAttribute("aria-checked", "false")
    expect(current).toHaveTextContent("@futuretrees")
    expect(other.querySelector("img")).toHaveAttribute(
      "src",
      "https://cdn.example/work.png"
    )
    expect(
      screen.getByRole("menuitem", { name: "Add another account" })
    ).toBeVisible()
  })

  it("switches on click without signing in, keeps the menu open until the switch lands, then closes", async () => {
    let finish!: () => void
    mocks.switchAccount.mockImplementationOnce(
      (id: string) =>
        new Promise<void>((resolve) => {
          finish = () => {
            mocks.setActive?.(id)
            resolve()
          }
        })
    )
    const onNavigate = vi.fn()
    render(() => <Harness onNavigate={onNavigate} />)
    const other = screen.getByRole("menuitemradio", {
      name: "Switch to Peyton at Work, @peyton-work",
    })
    await choose(other)

    expect(mocks.switchAccount).toHaveBeenCalledExactlyOnceWith(work.id)
    expect(mocks.addAccount).not.toHaveBeenCalled()
    // In flight: still open, the row busy, every row frozen.
    expect(other).toHaveAttribute("aria-busy", "true")
    expect(other).toHaveAttribute("aria-disabled", "true")
    expect(onNavigate).not.toHaveBeenCalled()

    finish()
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull())
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Switched to Peyton at Work"
    )
  })

  it("does nothing when the active account is chosen", async () => {
    render(() => <Harness />)
    await choose(
      screen.getByRole("menuitemradio", {
        name: "Peyton Spencer, current account",
      })
    )
    expect(mocks.switchAccount).not.toHaveBeenCalled()
  })

  it("offers sign-in again when the saved session has ended", async () => {
    mocks.switchAccount.mockRejectedValueOnce(
      new AccountSessionEndedError(work)
    )
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    try {
      render(() => <Harness />)
      await choose(
        screen.getByRole("menuitemradio", {
          name: "Switch to Peyton at Work, @peyton-work",
        })
      )
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
      const [message, options] = mocks.toastError.mock.calls[0]
      expect(message).toBe(
        "peyton@work.example was signed out on this device. Sign in again."
      )
      expect(options.action.label).toBe("Sign in again")
      // The account stayed listed and nothing else changed.
      expect(mocks.notifyError).not.toHaveBeenCalled()

      await options.action.onClick()
      await waitFor(() => expect(assign).toHaveBeenCalledOnce())
      expect(mocks.addAccount).toHaveBeenCalledOnce()
      expect(assign.mock.calls[0][0]).toMatch(/^\/login\?redirect=/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    ["any other failure", () => new Error("offline")],
    ["an ended session", () => new AccountSessionEndedError(work)],
  ])(
    "keeps the menu and the phone drawer open to retry after %s",
    async (_case, failure) => {
      mocks.switchAccount.mockRejectedValueOnce(failure())
      const onNavigate = vi.fn()
      render(() => <Harness onNavigate={onNavigate} />)
      const other = screen.getByRole("menuitemradio", {
        name: "Switch to Peyton at Work, @peyton-work",
      })
      await choose(other)
      await waitFor(() =>
        expect(
          mocks.notifyError.mock.calls.length +
            mocks.toastError.mock.calls.length
        ).toBe(1)
      )
      // Still open, no longer busy, and the same row can be tried again.
      await waitFor(() => expect(other).not.toHaveAttribute("aria-busy"))
      expect(other).toBeVisible()
      expect(other).not.toHaveAttribute("aria-disabled", "true")
      expect(onNavigate).not.toHaveBeenCalled()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()

      await choose(other)
      expect(mocks.switchAccount).toHaveBeenCalledTimes(2)
    }
  )

  it("reports any other failure with a retry and leaves the active account alone", async () => {
    mocks.switchAccount.mockRejectedValueOnce(new Error("offline"))
    render(() => <Harness />)
    await choose(
      screen.getByRole("menuitemradio", {
        name: "Switch to Peyton at Work, @peyton-work",
      })
    )
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0][2]).toMatchObject({
      operation: "Couldn't switch accounts",
    })
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it("adds another account through a fresh slot and the sign-in page", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", {
      ...window.location,
      pathname: "/chat",
      search: "?x=1",
      hash: "",
      assign,
    })
    try {
      render(() => <Harness />)
      await choose(
        screen.getByRole("menuitem", { name: "Add another account" })
      )
      await waitFor(() => expect(assign).toHaveBeenCalledOnce())
      expect(mocks.addAccount).toHaveBeenCalledOnce()
      expect(mocks.switchAccount).not.toHaveBeenCalled()
      expect(assign).toHaveBeenCalledWith(
        `/login?redirect=${encodeURIComponent("/chat?x=1")}`
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
