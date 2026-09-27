import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import FreeUsernamePrompt from "@/components/FreeUsernamePrompt"

const mocks = vi.hoisted(() => ({
  userQuery: {
    data: {
      balance: 0,
      email: "test@example.com",
      firstName: "Test",
      lastName: "User",
      username: "",
      handle: "",
      subscriptionStatus: "free",
      cancelAtPeriodEnd: false,
      planTier: 0,
      preferences: {
        preferredModels: {
          mainModel: "openai/gpt-4o-mini",
          programmerModel: "openai/gpt-4o-mini",
          imageModel: "openai/gpt-image-1",
          imageModelSize: "1024x1024",
        },
        theme: "system",
        tools: {
          imageGeneration: true,
          googleSearch: true,
          readLinks: true,
        },
        enterKeyBehavior: "send",
      },
    },
    isLoading: false,
  },
  setHandle: {
    isPending: false,
    mutateAsync: vi.fn(),
  },
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
  useSetDittoHandle: () => mocks.setHandle,
}))

describe("FreeUsernamePrompt", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn()
    document.body.innerHTML = ""
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    mocks.userQuery.data = {
      ...mocks.userQuery.data,
      username: "",
      handle: "",
    }
    mocks.userQuery.isLoading = false
    mocks.setHandle.isPending = false
    mocks.setHandle.mutateAsync.mockReset()
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("prompts users without a claimed handle", () => {
    render(() => <FreeUsernamePrompt />)

    expect(
      screen.getByRole("dialog", {
        name: "Claim your free Ditto handle",
      })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Ditto handle")).toBeInTheDocument()
  })

  it("stays hidden for users who already have a handle", () => {
    mocks.userQuery.data = {
      ...mocks.userQuery.data,
      username: "claimed",
      handle: "claimed",
    }

    render(() => <FreeUsernamePrompt />)

    expect(
      screen.queryByRole("dialog", {
        name: "Claim your free Ditto handle",
      })
    ).not.toBeInTheDocument()
  })

  it("can be dismissed for the current session", async () => {
    render(() => <FreeUsernamePrompt />)

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await Promise.resolve()
    await Promise.resolve()

    expect(
      screen.queryByRole("dialog", {
        name: "Claim your free Ditto handle",
      })
    ).not.toBeInTheDocument()
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
  })

  it("restores the accessible app when a cold chat reattaches its layout while Claim is open", async () => {
    const appRoot = document.getElementById("root")!
    const layout = document.createElement("main")
    layout.className = "main-layout"
    const chatButton = document.createElement("button")
    chatButton.textContent = "Open agent chats"
    layout.appendChild(chatButton)
    appRoot.appendChild(layout)
    render(() => <FreeUsernamePrompt />, { container: layout })

    expect(
      screen.getByRole("dialog", { name: "Claim your free Ditto handle" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open agent chats" })
    ).not.toBeInTheDocument()
    // A cold surface/Suspense transition can park and reinsert the same DOM
    // node without disposing the open dialog's portal or its Solid owner.
    layout.remove()
    appRoot.appendChild(layout)
    await Promise.resolve()
    await Promise.resolve()
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
    expect(appRoot).not.toHaveAttribute("aria-hidden")
    expect(layout).not.toHaveAttribute("aria-hidden")
    expect(screen.getByRole("button", { name: "Open agent chats" })).toBe(
      chatButton
    )
  })

  it("closes after claiming a handle", async () => {
    mocks.setHandle.mutateAsync.mockResolvedValue({ handle: "peyton" })

    render(() => <FreeUsernamePrompt />)

    fireEvent.input(screen.getByLabelText("Ditto handle"), {
      target: { value: "peyton" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Claim handle" }))
    await Promise.resolve()
    await Promise.resolve()

    expect(mocks.setHandle.mutateAsync).toHaveBeenCalledWith("peyton")
    expect(
      screen.queryByRole("dialog", {
        name: "Claim your free Ditto handle",
      })
    ).not.toBeInTheDocument()
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
  })

  it("does not open while another blocking dialog is active", () => {
    render(() => <FreeUsernamePrompt blocked />)

    expect(
      screen.queryByRole("alertdialog", {
        name: "Claim your free Ditto handle",
      })
    ).not.toBeInTheDocument()
  })
})
