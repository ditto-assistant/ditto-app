import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const featureState = { enabled: true }

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => featureState.enabled,
}))

import { InstagramLocalAuthPanel } from "./InstagramLocalAuthPanel"

describe("InstagramLocalAuthPanel", () => {
  afterEach(() => {
    cleanup()
    featureState.enabled = true
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("renders nothing when instagram_local_auth flag is OFF", () => {
    featureState.enabled = false
    render(() => <InstagramLocalAuthPanel />)
    expect(screen.queryByTestId("instagram-local-auth-panel")).toBeNull()
  })

  it("renders connected Instagram account and scheduled posts list in Ditto Desktop", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramLocalAuth: {
        status: vi.fn(async () => ({
          ok: true,
          value: {
            connected: true,
            browserAvailable: true,
            storageBackend: "local_chrome_profile",
            pendingAuth: false,
            userPresenceSupported: true,
            account: {
              username: "studio.ditto",
              name: "Ditto Studio",
              profileUrl: "https://www.instagram.com/studio.ditto/",
            },
            connectedAt: "2026-12-09T14:00:00.000Z",
            policy: {
              requireUserPresence: false,
              writeApprovalMode: "always_ask",
            },
          },
        })),
        connect: vi.fn(),
        cancel: vi.fn(),
        openSession: vi.fn(async () => ({ ok: true, value: true })),
        disconnect: vi.fn(async () => ({
          ok: true,
          value: { disconnected: true, clearedBrowserSession: true },
        })),
        updatePolicy: vi.fn(),
      },
      instagramWrite: {
        execute: vi.fn(),
        listScheduled: vi.fn(async () => ({
          ok: true,
          posts: [
            {
              id: "ig_sched_1",
              proposalId: "p1",
              status: "scheduled",
              scheduledFor: "2026-12-10T15:00:00.000Z",
              timezone: "America/New_York",
              caption: "Carousel launch tomorrow",
              mediaCount: 3,
              mediaNames: ["a.jpg", "b.jpg", "c.jpg"],
              isCarousel: true,
              createdAt: "2026-12-09T14:00:00.000Z",
              updatedAt: "2026-12-09T14:00:00.000Z",
            },
          ],
        })),
        onScheduleChange: () => () => undefined,
      },
    }

    render(() => <InstagramLocalAuthPanel />)

    await waitFor(() => {
      expect(screen.getByText("@studio.ditto")).toBeTruthy()
      expect(screen.getByTestId("instagram-scheduled-posts-list")).toBeTruthy()
      expect(screen.getByText("Carousel launch tomorrow")).toBeTruthy()
    })
  })

  it("hides Publish now for uncertain posts and still exposes Cancel when flag is turned off with queued posts", async () => {
    featureState.enabled = false
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        listScheduled: vi.fn(async () => ({
          ok: true,
          posts: [
            {
              id: "ig_sched_uncertain",
              proposalId: "p-u",
              status: "uncertain",
              scheduledFor: "2026-12-10T15:00:00.000Z",
              caption: "May already be posted",
              mediaCount: 1,
              mediaNames: ["a.jpg"],
              isCarousel: false,
              createdAt: "2026-12-09T14:00:00.000Z",
              updatedAt: "2026-12-09T14:00:00.000Z",
              errorMessage: "Check Instagram directly before trying again.",
            },
            {
              id: "ig_sched_paused",
              proposalId: "p-p",
              status: "scheduled",
              scheduledFor: "2026-12-11T15:00:00.000Z",
              caption: "Paused while flag is off",
              mediaCount: 1,
              mediaNames: ["b.jpg"],
              isCarousel: false,
              createdAt: "2026-12-09T14:00:00.000Z",
              updatedAt: "2026-12-09T14:00:00.000Z",
            },
          ],
        })),
        onScheduleChange: () => () => undefined,
      },
    }

    render(() => <InstagramLocalAuthPanel />)

    await waitFor(() => {
      expect(screen.getByTestId("instagram-scheduled-posts-list")).toBeTruthy()
      expect(screen.getByText("May already be posted")).toBeTruthy()
      expect(screen.getByText("Paused while flag is off")).toBeTruthy()
    })
    expect(screen.queryByRole("button", { name: /Publish now/i })).toBeNull()
    expect(screen.getByRole("button", { name: /Dismiss/i })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Cancel/i })).toBeTruthy()
  })
})
