/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "@/lib/apiBase"
import { AuthProvider, useAuth } from "./useAuth"

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => false,
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signOut: vi.fn(() => Promise.resolve()),
  },
}))

function SignOutButton() {
  const auth = useAuth()
  return <button onClick={() => void auth.signOut()}>Sign out</button>
}

describe("AuthProvider signOut", () => {
  beforeEach(() => {
    localStorage.clear()
    delete window.dittoDesktop
    vi.clearAllMocks()
  })

  it("clears logout storage while preserving the selected dev API endpoint", async () => {
    localStorage.setItem("hasSeenTOS", "true")
    localStorage.setItem(
      DEV_API_BASE_LOCAL_STORAGE_KEY,
      "https://staging-api-4.heyditto.ai"
    )
    localStorage.setItem("transient-chat-state", "remove-me")

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => {
      expect(localStorage.getItem("transient-chat-state")).toBeNull()
    })
    expect(localStorage.getItem("hasSeenTOS")).toBe("true")
    expect(localStorage.getItem(DEV_API_BASE_LOCAL_STORAGE_KEY)).toBe(
      "https://staging-api-4.heyditto.ai"
    )
  })

  it("clears the Electron social auth session on sign out", async () => {
    const clearAuthSession = vi.fn().mockResolvedValue({ ok: true })
    window.dittoDesktop = {
      clearAuthSession,
      onCommand: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      platform: "electron",
    }

    render(() => (
      <AuthProvider>
        <SignOutButton />
      </AuthProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => {
      expect(clearAuthSession).toHaveBeenCalledTimes(1)
    })
  })
})
