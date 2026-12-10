/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FLAG_INSTAGRAM_LOCAL } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

import { instagramCatalogConnection } from "@/lib/instagramLocalClient"
import { InstagramLocalPanel } from "./InstagramLocalPanel"

function desktop(api: Record<string, unknown>) {
  Object.assign(window, { dittoDesktop: { instagramLocal: api } })
}

describe("instagram catalog connection", () => {
  it("marks the apps row connected only after sign-in", () => {
    expect(instagramCatalogConnection(false)).toEqual({
      connected: false,
      status: "available",
    })
    expect(instagramCatalogConnection(true)).toEqual({
      connected: true,
      status: "connected",
    })
  })
})

describe("InstagramLocalPanel", () => {
  it("keeps a signed-in session when the panel mounts again", async () => {
    setTestFlags({ [FLAG_INSTAGRAM_LOCAL]: true })
    const calls: boolean[] = []
    desktop({
      status: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          signedIn: true,
          username: "ada",
          scheduledCount: 0,
          jobs: [],
        },
      }),
    })
    render(() => (
      <InstagramLocalPanel
        onSignedInChange={(signedIn) => calls.push(signedIn)}
      />
    ))
    await waitFor(() => {
      expect(calls).toEqual([true])
    })
    cleanup()
    render(() => (
      <InstagramLocalPanel
        onSignedInChange={(signedIn) => calls.push(signedIn)}
      />
    ))
    await waitFor(() => {
      expect(calls).toEqual([true, true])
    })
  })

  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("keeps the shown account when a status check is unavailable", async () => {
    setTestFlags({ [FLAG_INSTAGRAM_LOCAL]: true })
    desktop({
      status: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          scheduledCount: 1,
          jobs: [],
        },
      }),
      openSignIn: async () => ({
        ok: true,
        value: { ok: false, code: "status_unavailable" },
      }),
    })
    render(() => <InstagramLocalPanel />)
    fireEvent.click(screen.getByRole("button", { name: "Open Instagram" }))
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/Could not check/)
    })
    expect(screen.queryByText(/Signed in as/)).toBeNull()
    expect(screen.queryByText(/Sign in to Instagram/)).toBeNull()
  })

  it("does not claim schedules were cancelled when disconnect fails", async () => {
    setTestFlags({ [FLAG_INSTAGRAM_LOCAL]: true })
    desktop({
      status: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          scheduledCount: 2,
          jobs: [],
        },
      }),
      disconnect: async () => ({ ok: false, code: "failed" }),
    })
    render(() => <InstagramLocalPanel />)
    await waitFor(() => {
      expect(screen.getByText(/local schedules waiting/)).toBeTruthy()
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Stop driving Instagram" })
    )
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(
        /Could not stop Instagram/
      )
    })
    expect(screen.getByText(/local schedules waiting/)).toBeTruthy()
  })

  it("tells the apps row when sign-in and disconnect settle", async () => {
    setTestFlags({ [FLAG_INSTAGRAM_LOCAL]: true })
    const onSignedInChange = vi.fn()
    desktop({
      status: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          scheduledCount: 0,
          jobs: [],
        },
      }),
      openSignIn: async () => ({
        ok: true,
        value: { ok: true, code: "signed_in", signedIn: true, username: "ada" },
      }),
      disconnect: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          scheduledCount: 0,
          jobs: [],
        },
      }),
    })
    render(() => <InstagramLocalPanel onSignedInChange={onSignedInChange} />)
    fireEvent.click(screen.getByRole("button", { name: "Open Instagram" }))
    await waitFor(() => {
      expect(onSignedInChange).toHaveBeenCalledWith(true)
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Stop driving Instagram" })
    )
    await waitFor(() => {
      expect(onSignedInChange).toHaveBeenLastCalledWith(false)
    })
  })

  it("keeps a live sign-in after automation stops", async () => {
    setTestFlags({ [FLAG_INSTAGRAM_LOCAL]: true })
    const onSignedInChange = vi.fn()
    desktop({
      status: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          signedIn: true,
          username: "ada",
          scheduledCount: 0,
          jobs: [],
        },
      }),
      disconnect: async () => ({
        ok: true,
        value: {
          supported: true,
          profileScope: "ditto-browser-profile",
          browserRunning: true,
          signedIn: true,
          username: "ada",
          scheduledCount: 0,
          jobs: [],
        },
      }),
    })
    render(() => <InstagramLocalPanel onSignedInChange={onSignedInChange} />)
    await waitFor(() => {
      expect(onSignedInChange).toHaveBeenCalledWith(true)
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Stop driving Instagram" })
    )
    await waitFor(() => {
      expect(screen.getByText(/Signed in as/)).toBeTruthy()
    })
    expect(onSignedInChange).not.toHaveBeenCalledWith(false)
  })
})
