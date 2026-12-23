/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TELEPORT_CAPSULES_QUERY_KEY } from "@/hooks/useTeleport"
import DesktopTeleport from "./DesktopTeleport"

describe("DesktopTeleport", () => {
  const teleportPlan = vi.fn()
  const teleportPush = vi.fn()
  const onEvent = vi.fn(() => () => {})

  beforeEach(() => {
    teleportPlan.mockReset()
    teleportPush.mockReset()
    onEvent.mockClear()
    ;(window as unknown as Record<string, unknown>).dittoDesktop = {
      identity: {
        teleportPlan,
        teleportPush,
        onEvent,
      },
    }
  })

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).dittoDesktop
  })

  it("invalidates the teleport capsules query after a successful desktop push", async () => {
    teleportPlan.mockResolvedValue({
      ok: true,
      value: { root: "/code/app", repos: ["."] },
    })
    teleportPush.mockResolvedValue({ ok: true, value: undefined })

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")

    render(() => (
      <QueryClientProvider client={client}>
        <DesktopTeleport />
      </QueryClientProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Preview" }))
    flush()
    await screen.findByText(/\/code\/app/)

    fireEvent.click(screen.getByRole("button", { name: "Teleport project" }))
    flush()
    await waitFor(() => expect(teleportPush).toHaveBeenCalledWith(false))
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: [TELEPORT_CAPSULES_QUERY_KEY],
      })
    )
    expect(
      screen.getByText(/Teleported\. It appears in your capsules below\./)
    ).toBeInTheDocument()
  })
})
