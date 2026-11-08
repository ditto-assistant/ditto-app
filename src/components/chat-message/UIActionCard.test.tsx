import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { UIActionCard } from "./UIActionCard"
import {
  secretFormRequest,
  setSecretFormRequest,
} from "@/lib/secretFormRequest"

const navigation = vi.hoisted(() => ({
  tab: vi.fn(),
  open: vi.fn(),
  uid: "owner" as string | undefined,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (navigation.uid ? { uid: navigation.uid } : undefined),
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  setSettingsSurfaceTab: navigation.tab,
  requestSettings: navigation.open,
}))
afterEach(() => {
  navigation.uid = "owner"
  cleanup()
  vi.clearAllMocks()
  setSecretFormRequest(undefined)
})

describe("secure vault entry from chat", () => {
  it("opens Secrets without an owner-bound form request while auth restores", () => {
    navigation.uid = undefined
    render(() => (
      <UIActionCard
        action={{
          kind: "ui_action",
          title: "Save a secret",
          description: "",
          action: { type: "open_setting", target: "secrets.add" },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Open secure form" }))
    expect(navigation.open).toHaveBeenCalledExactlyOnceWith("secrets")
    expect(navigation.tab).not.toHaveBeenCalled()
    expect(secretFormRequest()).toBeUndefined()
  })

  it.each(["secrets.add", "secrets.discord"])(
    "opens the native secure form for %s",
    (target) => {
      render(() => (
        <UIActionCard
          action={{
            kind: "ui_action",
            title: "Save a secret",
            description: "",
            action: { type: "open_setting", target },
          }}
        />
      ))
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Open secure form" }))
      flush()
      expect(secretFormRequest()).toEqual({
        userId: "owner",
        provider: target === "secrets.discord" ? "discord" : undefined,
      })
      expect(navigation.open).toHaveBeenCalledExactlyOnceWith("secrets")
      expect(navigation.tab).not.toHaveBeenCalled()
    }
  )
  it("opens the vault list for rename and delete without creating a secret", () => {
    render(() => (
      <UIActionCard
        action={{
          kind: "ui_action",
          title: "Manage secrets",
          description: "",
          action: { type: "open_setting", target: "secrets.manage" },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }))
    expect(secretFormRequest()).toBeUndefined()
    expect(navigation.open).toHaveBeenCalledExactlyOnceWith("secrets")
  })
})
