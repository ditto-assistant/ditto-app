import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DiscordLinkScreen from "./DiscordLinkScreen"
import SlackLinkScreen from "./SlackLinkScreen"

const mocks = vi.hoisted(() => ({
  peek: vi.fn(),
  consume: vi.fn(),
  navigate: vi.fn(),
  switchAccount: vi.fn(),
  addAccount: vi.fn(),
  params: { token: "link-token" } as { token?: string },
  location: { pathname: "", search: "?token=link-token", hash: "" },
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/api/slack", () => ({
  peekIdentityLink: (...args: unknown[]) => mocks.peek(...args),
  consumeIdentityLink: (...args: unknown[]) => mocks.consume(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user",
      email: "personal@example.com",
      displayName: "Personal User",
      photoURL: null,
    }),
    isLoading: () => false,
    accountSessions: () => [
      {
        id: "default",
        uid: "user",
        email: "personal@example.com",
        displayName: "Personal User",
        photoURL: null,
        lastActiveAt: 2,
      },
      {
        id: "work",
        uid: "work-uid",
        email: "work@example.com",
        displayName: "Work User",
        photoURL: null,
        lastActiveAt: 1,
      },
    ],
    activeAccountID: () => "default",
    switchAccount: mocks.switchAccount,
    addAccount: mocks.addAccount,
  }),
}))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe.each([
  {
    provider: "Slack",
    path: "/connect/slack-link",
    Screen: SlackLinkScreen,
  },
  {
    provider: "Discord",
    path: "/connect/discord-link",
    Screen: DiscordLinkScreen,
  },
])("$provider identity link", ({ provider, path, Screen }) => {
  const linkButton = () =>
    screen.getByRole("button", { name: `Link ${provider} to this account` })

  beforeEach(() => {
    mocks.peek.mockReset()
    mocks.peek.mockResolvedValue({
      provider: provider.toLowerCase(),
      teamId: "T123",
      teamName: "Acme Workspace",
      externalUserId: "U999",
      authorized: true,
    })
    mocks.consume.mockReset()
    mocks.consume.mockResolvedValue(undefined)
    mocks.navigate.mockReset()
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    mocks.addAccount.mockReset()
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.params.token = "link-token"
    mocks.location.pathname = path
  })
  afterEach(cleanup)

  it("waits for an explicit press before linking the signed-in account", async () => {
    render(() => <Screen />)

    expect(screen.getByText("Linking to")).toBeInTheDocument()
    expect(screen.getByText("Personal User")).toBeInTheDocument()
    await settle()
    expect(mocks.consume).not.toHaveBeenCalled()

    fireEvent.click(linkButton())
    flush()
    await waitFor(() =>
      expect(screen.getByText(/account is linked/)).toBeInTheDocument()
    )
    expect(mocks.consume).toHaveBeenCalledOnce()
    expect(mocks.consume).toHaveBeenCalledWith("link-token")
    expect(screen.queryByTestId("acting-account-chooser")).toBeNull()
  })

  it("does not link when the user switches accounts, and clears the error", async () => {
    mocks.consume.mockRejectedValueOnce(new Error("already linked elsewhere"))
    render(() => <Screen />)
    await settle()

    fireEvent.click(linkButton())
    flush()
    expect(
      await screen.findByText("already linked elsewhere")
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()
    await waitFor(() =>
      expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    )
    expect(screen.queryByText("already linked elsewhere")).toBeNull()
    await waitFor(() => expect(linkButton()).not.toBeDisabled())
    expect(mocks.consume).toHaveBeenCalledOnce()

    fireEvent.click(linkButton())
    flush()
    await waitFor(() => expect(mocks.consume).toHaveBeenCalledTimes(2))
  })

  it("adds an account and returns to the full link URL", async () => {
    render(() => <Screen />)

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    flush()

    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    expect(mocks.navigate).toHaveBeenCalledWith(
      `/login?redirect=${encodeURIComponent(`${path}?token=link-token`)}`
    )
    expect(mocks.consume).not.toHaveBeenCalled()
  })

  it("reports a link without a token and offers nothing to press", async () => {
    mocks.params.token = undefined
    render(() => <Screen />)

    expect(
      screen.getByText("This link is missing its token.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: `Link ${provider} to this account` })
    ).toBeNull()
    await settle()
    expect(mocks.consume).not.toHaveBeenCalled()
  })

  it("shows workspace context and refuses linking when account is unauthorized (P1-1)", async () => {
    mocks.peek.mockResolvedValueOnce({
      provider: provider.toLowerCase(),
      teamId: "T_ATK",
      teamName: "Attacker Org",
      externalUserId: "U_ATK",
      authorized: false,
    })
    render(() => <Screen />)

    expect(await screen.findByText("Attacker Org")).toBeInTheDocument()
    expect(screen.getByText("U_ATK")).toBeInTheDocument()
    await waitFor(() => expect(linkButton()).toBeDisabled())
    fireEvent.click(linkButton())
    flush()
    await settle()
    expect(mocks.consume).not.toHaveBeenCalled()
  })
})
