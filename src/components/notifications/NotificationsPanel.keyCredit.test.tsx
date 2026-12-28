/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ingestSocketNotification,
  isNotificationUnread,
  keyCreditFromMetadata,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { inboxEntries } from "@/hooks/useNotificationInbox"
import { InboxRowSchema } from "@/api/notifications"
import { NotificationList } from "./NotificationsPanel"

const mocks = vi.hoisted(() => ({ requestSettings: vi.fn() }))

vi.mock("@/hooks/useHomeScreen", async (importActual) => ({
  ...(await importActual<typeof import("@/hooks/useHomeScreen")>()),
  requestSettings: mocks.requestSettings,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  workspaceLabel: () => "",
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    error: () => null,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

const CREDIT_URL = "https://openrouter.ai/settings/credits"

function receive(metadata?: Record<string, unknown>) {
  ingestSocketNotification({
    type: "notification",
    id: "n1",
    data: {
      notificationId: "n1",
      kind: "provider_key_out_of_credit",
      title: "Your OpenRouter key is out of credit",
      body: "New memories are saved.",
      href: "/settings/models",
      severity: "warning",
      metadata,
    },
  })
  flush()
}

describe("a provider key out of credit", () => {
  beforeEach(() => setNotificationScope("user-1"))
  afterEach(() => {
    resetNotificationsForTest()
    vi.clearAllMocks()
  })

  it("links the provider's credit page and Settings → Models", () => {
    receive({ creditUrl: CREDIT_URL })
    render(() => <NotificationList />)
    const add = screen.getByRole("link", { name: "Add credit" })
    expect(add).toHaveAttribute("href", CREDIT_URL)
    expect(add).toHaveAttribute("target", "_blank")
    expect(add).toHaveAttribute("rel", "noopener noreferrer")
    fireEvent.click(screen.getByRole("button", { name: "Settings → Models" }))
    flush()
    expect(mocks.requestSettings).toHaveBeenCalledWith("models")
    expect(isNotificationUnread("srv:n1")).toBe(false)
  })

  it("opens Settings → Models in place when the row is tapped", () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    receive({ creditUrl: CREDIT_URL })
    render(() => <NotificationList />)
    fireEvent.click(
      screen.getByRole("button", { name: /^Your OpenRouter key/ })
    )
    flush()
    expect(mocks.requestSettings).toHaveBeenCalledWith("models")
    expect(assign).not.toHaveBeenCalled()
    expect(isNotificationUnread("srv:n1")).toBe(false)
  })

  it.each([
    "https://platform.openai.com/settings/organization/billing/overview",
    "https://platform.claude.com/settings/billing",
  ])("links the known credit page %s", (creditUrl) => {
    receive({ creditUrl })
    render(() => <NotificationList />)
    expect(screen.getByRole("link", { name: "Add credit" })).toHaveAttribute(
      "href",
      creditUrl
    )
  })

  it.each([
    undefined,
    7,
    "not a url",
    "javascript:alert(1)",
    "http://openrouter.ai/settings/credits",
    "https://example.com/settings/credits",
    "https://openrouter.ai.evil.example/settings/credits",
    "https://evil.openrouter.ai/settings/credits",
    "https://openrouter.ai@evil.example/settings/credits",
    "https://openrouter.ai:8443/settings/credits",
    "https://user@openrouter.ai/settings/credits",
  ])("keeps only the settings link when the credit page is %s", (creditUrl) => {
    receive({ creditUrl })
    render(() => <NotificationList />)
    expect(screen.queryByRole("link", { name: "Add credit" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Settings → Models" })
    ).toBeInTheDocument()
  })

  it("checks the address on a browser without URL.canParse", () => {
    const canParse = Object.getOwnPropertyDescriptor(URL, "canParse")
    // Shadowed, not deleted: the test environment's URL may inherit it.
    Object.defineProperty(URL, "canParse", {
      value: undefined,
      configurable: true,
    })
    try {
      const read = (creditUrl: string) =>
        keyCreditFromMetadata("provider_key_out_of_credit", { creditUrl })
      expect(read(CREDIT_URL)).toEqual({ creditUrl: CREDIT_URL })
      expect(read("not a url")).toEqual({ creditUrl: undefined })
    } finally {
      if (canParse) Object.defineProperty(URL, "canParse", canParse)
      else Reflect.deleteProperty(URL, "canParse")
    }
  })

  it("reads the same link from the saved inbox, and for no other kind", () => {
    const row = (type: string) =>
      InboxRowSchema.parse({
        id: type,
        type,
        title: "t",
        metadata: { creditUrl: CREDIT_URL },
      })
    const [own, other] = inboxEntries(
      [row("provider_key_out_of_credit"), row("billing_low_balance")],
      "user-1",
      [],
      ((s: string) => s) as never
    )
    expect(own.keyCredit).toEqual({ creditUrl: CREDIT_URL })
    expect(other.keyCredit).toBeUndefined()
  })
})
