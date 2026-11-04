import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import DesktopMusicController from "./DesktopMusicController"

const mock = vi.hoisted(() => ({ user: (() => null) as () => unknown }))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: () => mock.user() }) }))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => "https://api.heyditto.ai" }))

afterEach(() => { cleanup(); delete window.dittoDesktop })

it("does not reconnect an old native account when token refresh finishes after a switch", async () => {
  let finishOld!: (token: string) => void
  const oldToken = new Promise<string>((resolve) => { finishOld = resolve })
  const old = { uid: "old", getIdToken: vi.fn(() => oldToken) }
  const next = { uid: "next", getIdToken: vi.fn(async () => "next-token") }
  const [user, setUser] = createSignal<typeof old | typeof next | null>(old)
  mock.user = user
  const link = vi.fn(async () => ({ ok: true, value: { connected: true, leaseID: "next-lease" } }))
  const unlink = vi.fn(async () => ({ ok: true, value: true }))
  window.dittoDesktop = { capabilities: { omnisynthRelayLink: link, omnisynthRelayUnlink: unlink, onEvent: () => () => {} } } as unknown as typeof window.dittoDesktop
  render(() => <DesktopMusicController />)
  await waitFor(() => expect(old.getIdToken).toHaveBeenCalled())
  setUser(next)
  flush()
  await waitFor(() => expect(link).toHaveBeenCalledWith("next", "next-token", "https://api.heyditto.ai"))
  finishOld("old-token")
  await Promise.resolve()
  await Promise.resolve()
  expect(link.mock.calls).toHaveLength(1)
  expect(unlink).toHaveBeenCalledWith("old")
})
