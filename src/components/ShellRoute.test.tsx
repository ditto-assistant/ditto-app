import { createSignal, flush, onCleanup } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import ShellRoute from "./ShellRoute"

const mocks = vi.hoisted(() => ({
  homeMounts: 0,
  homeUnmounts: 0,
  urlSyncMounts: 0,
  errorHostUnmounts: 0,
}))

const [pathname, setPathname] = createSignal("/")

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return pathname()
    },
    search: "",
    hash: "",
  }),
}))
vi.mock("@/components/HomeScreen", () => ({
  default: () => {
    mocks.homeMounts++
    onCleanup(() => mocks.homeUnmounts++)
    return <div data-testid="home" />
  },
}))
vi.mock("@/components/ViewUrlSync", () => ({
  default: () => {
    mocks.urlSyncMounts++
    return null
  },
}))
vi.mock("@/components/WebPushNotificationsController", () => ({
  WebPushLaunchTap: () => null,
}))
vi.mock("@/lib/errors/ErrorActionHost", () => ({
  ErrorActionHost: () => {
    onCleanup(() => mocks.errorHostUnmounts++)
    return null
  },
}))
vi.mock("@/components/ui/Layout", () => ({
  default: (props: { children: unknown }) => (
    <div>{props.children as never}</div>
  ),
}))

afterEach(() => {
  cleanup()
  mocks.homeMounts = 0
  mocks.homeUnmounts = 0
  mocks.urlSyncMounts = 0
  mocks.errorHostUnmounts = 0
})

describe("ShellRoute (DITTO-1771)", () => {
  it.each(["/nope", "/nonexistent-xyz"])(
    "shows not-found for %s without mounting the URL sync that redirects home",
    (path) => {
      setPathname(path)
      flush()
      render(() => <ShellRoute />)
      flush()
      expect(
        screen.getByRole("heading", { name: "Page not found" })
      ).toBeTruthy()
      expect(
        screen
          .getByRole("link", { name: /Go to Ditto home/ })
          .getAttribute("href")
      ).toBe("/")
      expect(screen.queryByTestId("home")).toBeNull()
      expect(mocks.urlSyncMounts).toBe(0)
      expect(pathname()).toBe(path)
    }
  )

  it.each(["/", "/chat", "/chat/abc", "/settings/general", "/files/graph"])(
    "renders the shell for %s",
    (path) => {
      setPathname(path)
      flush()
      render(() => <ShellRoute />)
      flush()
      expect(screen.getByTestId("home")).toBeTruthy()
      expect(
        screen.queryByRole("heading", { name: "Page not found" })
      ).toBeNull()
      expect(mocks.urlSyncMounts).toBe(1)
    }
  )

  it("keeps error-toast actions registered across a not-found page", () => {
    setPathname("/chat")
    flush()
    render(() => <ShellRoute />)
    flush()
    setPathname("/nope")
    flush()
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy()
    expect(mocks.errorHostUnmounts).toBe(0)
  })

  it("keeps HomeScreen mounted while moving between surfaces", () => {
    setPathname("/")
    flush()
    render(() => <ShellRoute />)
    flush()
    for (const path of ["/chat", "/chat/abc", "/files", "/settings/general"]) {
      setPathname(path)
      flush()
    }
    expect(mocks.homeMounts).toBe(1)
    expect(mocks.homeUnmounts).toBe(0)
  })
})
