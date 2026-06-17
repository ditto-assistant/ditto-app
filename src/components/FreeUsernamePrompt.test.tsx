import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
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
        memory: {
          shortTermMemoryCount: 10,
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
  useStableUserData: () => ({
    query: mocks.userQuery,
    user: () => mocks.userQuery.data,
  }),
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
      screen.getByRole("alertdialog", {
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
      screen.queryByRole("alertdialog", {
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
      screen.queryByRole("alertdialog", {
        name: "Claim your free Ditto handle",
      })
    ).not.toBeInTheDocument()
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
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
      screen.queryByRole("alertdialog", {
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
