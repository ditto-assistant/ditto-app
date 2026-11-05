import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { UIActionCard } from "./UIActionCard"
import {
  secretFormRequest,
  setSecretFormRequest,
} from "@/lib/secretFormRequest"

const navigation = vi.hoisted(() => ({ tab: vi.fn(), open: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  setSettingsSurfaceTab: navigation.tab,
  requestSettings: navigation.open,
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setSecretFormRequest(undefined)
})

describe("secure vault entry from chat", () => {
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
      expect(navigation.tab).toHaveBeenCalledWith("secrets")
      expect(navigation.open).toHaveBeenCalledOnce()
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
    expect(navigation.tab).toHaveBeenCalledWith("secrets")
  })
})
