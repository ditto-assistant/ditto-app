import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GitHubSignInSection from "./GitHubSignInSection"

const mocks = vi.hoisted(() => ({
  readUser: (() => null) as () => User | null,
  identity: vi.fn(),
  prepare: vi.fn(),
  link: vi.fn(),
  remove: vi.fn(),
  native: false,
  browser: vi.fn(),
}))
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.readUser() }),
}))
vi.mock("@/api/githubIdentity", () => ({ getGitHubIdentity: mocks.identity }))
vi.mock("@/lib/githubSignIn", () => ({
  prepareGitHubSignInLink: mocks.prepare,
  removeGitHubSignIn: mocks.remove,
  gitHubSignInBrowserURL: () => "https://pr-3458-app.heyditto.ai/github/setup",
  openGitHubSignInInBrowser: mocks.browser,
}))

const account = (uid = "ditto-a") =>
  ({
    uid,
    email: `${uid}@example.test`,
    emailVerified: true,
    providerData: [{ providerId: "password", uid }],
    reload: vi.fn(async () => {}),
    getIdToken: vi.fn(async () => "refreshed-token"),
  }) as unknown as User
let setUser: (value: User) => User
beforeEach(() => {
  vi.resetAllMocks()
  mocks.native = false
  const [user, update] = createSignal<User | null>(account())
  mocks.readUser = user
  setUser = update as (value: User) => User
  mocks.identity.mockResolvedValue({ linked: false, canUnlink: false })
  mocks.prepare.mockImplementation(async (resolve: () => Promise<unknown>) => {
    await resolve()
    return mocks.link
  })
})
afterEach(cleanup)
function mount(onVerified?: (identity: unknown) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <GitHubSignInSection onVerified={onVerified} />
    </QueryClientProvider>
  ))
}

describe("GitHub sign-in settings", () => {
  it("reports identity as unknown and offers retry after a failed refresh", async () => {
    mocks.native = true
    mocks.identity.mockResolvedValue({
      linked: true,
      githubUserID: "123",
      canUnlink: true,
    })
    const observed = vi.fn()
    mount(observed)
    await screen.findByText("GitHub is linked to this account.")
    expect(observed).toHaveBeenLastCalledWith({
      linked: true,
      githubUserID: "123",
      canUnlink: true,
    })
    mocks.identity.mockRejectedValueOnce(new Error("lookup unavailable"))
    await fireEvent.click(
      screen.getByRole("button", { name: "Refresh sign-in status" })
    )
    await screen.findByText("GitHub sign-in couldn't be checked.")
    expect(observed).toHaveBeenLastCalledWith(undefined)
    expect(
      screen.queryByText("GitHub is linked to this account.")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible()
  })

  it("returns a cancelled authorization to fresh confirmation instead of retaining a consumed proof", async () => {
    mocks.link.mockRejectedValueOnce(
      Object.assign(new Error("cancelled"), {
        code: "auth/popup-closed-by-user",
      })
    )
    mount()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Link GitHub sign-in" })
    )
    await fireEvent.input(screen.getByLabelText("Current password"), {
      target: { value: "password" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Confirm Ditto account" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Authorize GitHub sign-in" })
    )
    await screen.findByRole("button", { name: "Confirm Ditto account" })
    expect(screen.getByLabelText("Current password")).toHaveValue("")
    expect(
      screen.queryByRole("button", { name: "Authorize GitHub sign-in" })
    ).not.toBeInTheDocument()
  })
  it("offers native browser management and refreshes the same account after returning", async () => {
    mocks.native = true
    const current = mocks.readUser()!
    mount()
    await fireEvent.click(
      await screen.findByRole("button", {
        name: "Manage GitHub sign-in in browser",
      })
    )
    await waitFor(() => expect(mocks.browser).toHaveBeenCalledOnce())
    expect(mocks.prepare).not.toHaveBeenCalled()
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("button", { name: "Link GitHub sign-in" })
    ).not.toBeInTheDocument()
    mocks.identity.mockResolvedValue({
      linked: true,
      githubUserID: "123",
      canUnlink: true,
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Refresh sign-in status" })
      ).not.toBeDisabled()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Refresh sign-in status" })
    )
    await screen.findByText("GitHub is linked to this account.")
    expect(current.reload).toHaveBeenCalledOnce()
    expect(current.getIdToken).toHaveBeenCalledWith(true)
    expect(mocks.identity).toHaveBeenLastCalledWith(
      current,
      expect.any(AbortSignal)
    )
  })
  it("requires an explicit action and account proof before linking", async () => {
    mocks.prepare.mockImplementation(
      async (resolve: () => Promise<unknown>) => {
        expect(await resolve()).toEqual({
          kind: "password",
          password: "correct-password",
        })
        return mocks.link
      }
    )
    mocks.link.mockImplementation(async () => {
      mocks.identity.mockResolvedValue({
        linked: true,
        githubUserID: "123",
        canUnlink: true,
      })
    })
    mount()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Link GitHub sign-in" })
    )
    expect(mocks.link).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Confirm Ditto account" })
    ).toBeDisabled()
    await fireEvent.input(screen.getByLabelText("Current password"), {
      target: { value: "correct-password" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Confirm Ditto account" })
    )
    expect(mocks.link).not.toHaveBeenCalled()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Authorize GitHub sign-in" })
    )
    await screen.findByTestId("github-sign-in-linked")
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument()
  })

  it("does not render a raw provider error or claim success after a collision", async () => {
    mocks.link.mockRejectedValue(
      Object.assign(new Error("secret-provider-token-sentinel"), {
        code: "auth/credential-already-in-use",
      })
    )
    mount()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Link GitHub sign-in" })
    )
    await fireEvent.input(screen.getByLabelText("Current password"), {
      target: { value: "password" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Confirm Ditto account" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Authorize GitHub sign-in" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Those credentials already belong to another Ditto account."
    )
    expect(document.body).not.toHaveTextContent(
      "secret-provider-token-sentinel"
    )
    expect(
      screen.queryByTestId("github-sign-in-linked")
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Current password")).toHaveValue("")
  })

  it("does not show the previous account's late identity response after switching", async () => {
    let finishFirst!: (value: unknown) => void
    mocks.identity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        })
    )
    mount()
    await waitFor(() => expect(mocks.identity).toHaveBeenCalledTimes(1))
    setUser(account("ditto-b"))
    await screen.findByRole("button", { name: "Link GitHub sign-in" })
    finishFirst({ linked: true, githubUserID: "123", canUnlink: true })
    await waitFor(() => expect(mocks.identity).toHaveBeenCalledTimes(2))
    expect(
      screen.queryByTestId("github-sign-in-linked")
    ).not.toBeInTheDocument()
  })

  it("hides removal when the backend reports that GitHub is the last usable method", async () => {
    mocks.identity.mockResolvedValue({
      linked: true,
      githubUserID: "123",
      canUnlink: false,
    })
    mount()
    await screen.findByTestId("github-sign-in-linked")
    expect(
      screen.queryByRole("button", { name: "Remove GitHub sign-in" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Add another sign-in method before removing GitHub.")
    ).toBeVisible()
  })

  it("discards a confirmed account's pending GitHub authorization when the active account changes", async () => {
    mount()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Link GitHub sign-in" })
    )
    await fireEvent.input(screen.getByLabelText("Current password"), {
      target: { value: "password" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Confirm Ditto account" })
    )
    await screen.findByRole("button", { name: "Authorize GitHub sign-in" })
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument()
    setUser(account("ditto-b"))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Authorize GitHub sign-in" })
      ).not.toBeInTheDocument()
    )
    expect(mocks.link).not.toHaveBeenCalled()
  })
})
