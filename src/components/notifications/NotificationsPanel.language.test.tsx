/// <reference lib="dom" />
import { flush } from "solid-js"
import { render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider, LOCALE_STORAGE_KEY } from "@/i18n"
import {
  resetNotificationsForTest,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { NotificationList } from "./NotificationsPanel"

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

describe("notification rows in German", () => {
  beforeEach(() => window.localStorage.setItem(LOCALE_STORAGE_KEY, "de"))
  afterEach(() => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY)
    resetNotificationsForTest()
    flush()
  })

  const renderList = () =>
    render(() => (
      <AppTranslationProvider>
        <NotificationList onDismiss={vi.fn()} />
      </AppTranslationProvider>
    ))

  it("translates the reply title and keeps the person's own words", async () => {
    upsertNotification({
      id: "srv:reply",
      serverId: "reply",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "Plan my week",
      timestamp: Date.now(),
    })
    renderList()

    expect(await screen.findByText("Ditto hat geantwortet")).toBeInTheDocument()
    expect(screen.getByText("Plan my week")).toBeInTheDocument()
    expect(screen.getByText("jetzt")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Schließen: Ditto hat geantwortet" })
    ).toBeInTheDocument()
  })

  it("leaves a title from another kind of notification alone", async () => {
    upsertNotification({
      id: "srv:run",
      serverId: "run",
      kind: "agent_job",
      serverKind: "agent_job_completed",
      title: "Ditto replied",
      body: "Report",
      timestamp: Date.now(),
    })
    renderList()

    expect(await screen.findByText("jetzt")).toBeInTheDocument()
    expect(screen.getByText("Ditto replied")).toBeInTheDocument()
  })
})
