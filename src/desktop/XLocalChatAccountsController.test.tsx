import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FLAG_X_LOCAL_CONNECTED_ACCOUNTS } from "@/api/features"
import { localXMentionOptions } from "@/lib/localXMentionOption"
import type { DesktopXLocalStatus } from "@/types/desktop"
import { setTestFlags } from "@/test/featureFlags"

const [uidSignal, setUidSignal] = createSignal<string | null>(null)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = uidSignal()
      return uid ? { uid } : null
    },
  }),
}))

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

import XLocalChatAccountsController from "./XLocalChatAccountsController"
import {
  clearXLocalChatAccounts,
  noteXLocalStatusForChat,
  xLocalChatAccounts,
} from "./xLocalChatAccounts"

const identityT = ((key: string, vars?: Record<string, string>) =>
  key.replace(
    /\{\{(\w+)\}\}/g,
    (_, name: string) => vars?.[name] ?? ""
  )) as never

const policy = { requireUserPresence: true, writeApprovalMode: "always_ask" }

function desktopStatus(connected: boolean): DesktopXLocalStatus {
  return {
    connected,
    vaultAvailable: true,
    storageBackend: "macos_keychain",
    pendingAuth: false,
    userPresenceSupported: true,
    account: connected
      ? {
          id: "1867000000000000001",
          username: "peyton",
          name: "Peyton",
          profileImageUrl: "https://pbs.twimg.com/profile.jpg",
        }
      : null,
    connectedAt: connected ? "2026-12-10T00:00:00Z" : null,
    policy,
  } as DesktopXLocalStatus
}

/** Ditto Desktop's preload bridge with a status the test controls. */
function installDesktop(initiallyConnected: boolean) {
  let connected = initiallyConnected
  const status = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: desktopStatus(connected) })
  )
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    xLocalAuth: { status },
  }
  return {
    status,
    setConnected(next: boolean) {
      connected = next
    },
  }
}

/** Lets every pending status read finish (they cross several awaits). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** What the composer's @ Apps list offers for X right now. */
const appsBarXEntries = () =>
  localXMentionOptions(xLocalChatAccounts("uid-1"), identityT)

describe("XLocalChatAccountsController", () => {
  afterEach(() => {
    cleanup()
    setUidSignal(null)
    setTestFlags({})
    clearXLocalChatAccounts()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("puts a connected Desktop X account in the Apps bar and on each chat turn", async () => {
    installDesktop(true)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    render(() => <XLocalChatAccountsController />)

    await waitFor(() =>
      expect(xLocalChatAccounts("uid-1")).toEqual([
        {
          app: "x",
          id: "1867000000000000001",
          username: "peyton",
          name: "Peyton",
        },
      ])
    )
    // Public metadata only: nothing else from the Desktop status travels.
    expect(JSON.stringify(xLocalChatAccounts("uid-1"))).not.toMatch(
      /profile|policy|storage|keychain|cookie|token/i
    )
    const [entry] = appsBarXEntries()
    expect(entry).toMatchObject({
      kind: "app",
      label: "X",
      iconKind: "x",
      contextMention: { type: "app", id: "x-local" },
    })
    expect(entry.detail).toContain("@peyton")
    // Another signed-in Ditto account never reads this one's publication.
    expect(xLocalChatAccounts("uid-2")).toEqual([])
  })

  it("removes the account when it is disconnected in Settings, and on the next focus read", async () => {
    const desktop = installDesktop(true)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    render(() => <XLocalChatAccountsController />)
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))

    // Settings > Connectors > X > Disconnect publishes the fresh status.
    desktop.setConnected(false)
    noteXLocalStatusForChat({
      ...desktopStatus(false),
      supported: true,
      platform: "desktop",
    })
    expect(appsBarXEntries()).toEqual([])
    expect(xLocalChatAccounts("uid-1")).toEqual([])

    // A reconnect elsewhere is picked up when the window regains focus.
    desktop.setConnected(true)
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))
    desktop.setConnected(false)
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(appsBarXEntries()).toEqual([]))
  })

  it("publishes nothing while the flag is off, and clears when it is turned off", async () => {
    const desktop = installDesktop(true)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: false })
    render(() => <XLocalChatAccountsController />)
    await Promise.resolve()
    expect(desktop.status).not.toHaveBeenCalled()
    expect(appsBarXEntries()).toEqual([])
    // A Settings status read while off is ignored too.
    noteXLocalStatusForChat({
      ...desktopStatus(true),
      supported: true,
      platform: "desktop",
    })
    expect(appsBarXEntries()).toEqual([])

    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: false })
    await waitFor(() => expect(appsBarXEntries()).toEqual([]))
  })

  it("never lets a status read that started before a Settings disconnect restore the account", async () => {
    const desktop = installDesktop(true)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    render(() => <XLocalChatAccountsController />)
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))

    // A focus read is in flight and will answer "connected"...
    let answer!: (value: { ok: true; value: DesktopXLocalStatus }) => void
    desktop.status.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        })
    )
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(answer).toBeTypeOf("function"))

    // ...when Settings disconnects and publishes the fresh status.
    desktop.setConnected(false)
    noteXLocalStatusForChat({
      ...desktopStatus(false),
      supported: true,
      platform: "desktop",
    })
    expect(appsBarXEntries()).toEqual([])

    answer({ ok: true, value: desktopStatus(true) })
    await settle()
    expect(appsBarXEntries()).toEqual([])
    expect(xLocalChatAccounts("uid-1")).toEqual([])
  })

  it("publishes the newest of two overlapping reads", async () => {
    const desktop = installDesktop(false)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    render(() => <XLocalChatAccountsController />)
    await waitFor(() => expect(desktop.status).toHaveBeenCalledTimes(1))
    await Promise.resolve()

    const answers: ((value: {
      ok: true
      value: DesktopXLocalStatus
    }) => void)[] = []
    desktop.status.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve)
        })
    )
    window.dispatchEvent(new Event("focus"))
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(answers).toHaveLength(2))

    // The newer read answers first; the older one must not overwrite it.
    answers[1]({ ok: true, value: desktopStatus(true) })
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))
    answers[0]({ ok: true, value: desktopStatus(false) })
    await settle()
    expect(appsBarXEntries()).toHaveLength(1)
  })

  it("clears on sign-out", async () => {
    installDesktop(true)
    setUidSignal("uid-1")
    setTestFlags({ [FLAG_X_LOCAL_CONNECTED_ACCOUNTS]: true })
    render(() => <XLocalChatAccountsController />)
    await waitFor(() => expect(appsBarXEntries()).toHaveLength(1))
    setUidSignal(null)
    // Cleared, not merely hidden: the same account signing back in starts
    // empty until the controller reads Desktop again.
    await waitFor(() => expect(xLocalChatAccounts("uid-1")).toEqual([]))
  })
})
