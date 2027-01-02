/// <reference lib="dom" />
import { createSignal, flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import type { User } from "@/api/getUser"
import { DittoBackendError } from "@/types/errors"
import AccountTabContent, { AccountProfileEditor } from "./AccountTabContent"
import { readProfileDraft } from "./profileDraft"

const mocks = vi.hoisted(() => ({
  authUser: {
    uid: "user-123",
    email: "test@example.com",
    displayName: "Test User",
    photoURL: null,
    providerData: [{ providerId: "password" }],
    getIdToken: vi.fn(),
  },
  userQuery: {
    data: undefined as unknown,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  },
  avatarURL: "https://example.com/avatar.png",
  persistentAvatarURL: "blob:account-avatar",
  persistentAvatarSource: undefined as
    | (() => string | null | undefined)
    | undefined,
  accountSessions: [
    {
      id: "default",
      uid: "user-123",
      email: "test@example.com",
      displayName: "Test User",
      photoURL: null,
      lastActiveAt: 1,
    },
  ],
  activeAccountID: "default",
  addAccount: vi.fn(),
  switchAccount: vi.fn(),
  removeAccount: vi.fn(),
  deleteProfileAvatar: vi.fn(),
  setDittoHandle: vi.fn(),
  updateProfileDetails: vi.fn(),
  updateUserName: vi.fn(),
  notifyError: vi.fn(),
  uploadProfileAvatar: vi.fn(),
  isNativeIOS: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
    isLoading: () => false,
    error: () => null,
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => mocks.activeAccountID,
    addAccount: mocks.addAccount,
    switchAccount: mocks.switchAccount,
    removeAccount: mocks.removeAccount,
    signOut: vi.fn(),
    getToken: vi.fn(),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
  userQueryKey: (userId: string | undefined) => ["user", userId] as const,
}))

vi.mock("@/hooks/useUserAvatar", () => ({
  useUserAvatar: () => () => mocks.avatarURL,
}))

vi.mock("@/hooks/usePersistentAvatarSrc", () => ({
  usePersistentAvatarSrc: (source: () => string | null | undefined) => {
    mocks.persistentAvatarSource = source
    return () => mocks.persistentAvatarURL
  },
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    status: () => ({ accepted: true, version: "test", acceptedAt: null }),
    isLoading: () => false,
    hasAccepted: () => true,
    ensureAIDataConsent: vi.fn(),
  }),
}))

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativeIOSPlatform: () => mocks.isNativeIOS,
}))

vi.mock("@/api/handle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/handle")>()
  return {
    ...actual,
    setDittoHandle: mocks.setDittoHandle,
  }
})

vi.mock("@/api/profile", () => ({
  deleteProfileAvatar: mocks.deleteProfileAvatar,
  updateProfileDetails: mocks.updateProfileDetails,
  uploadProfileAvatar: mocks.uploadProfileAvatar,
}))

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return {
    ...actual,
    notifyError: (...args: Parameters<typeof actual.notifyError>) => {
      mocks.notifyError(...args)
      return actual.notifyError(...args)
    },
  }
})

vi.mock("@/api/updateUserName", () => ({
  updateUserName: mocks.updateUserName,
}))

function makeUser(overrides: Partial<User> = {}): User {
  return {
    balance: 100,
    email: "test@example.com",
    firstName: "Test",
    lastName: "User",
    username: "test_user",
    handle: "test_user",
    avatarURL: "https://example.com/profile-avatar.png",
    profileDescription: "Building useful tools.",
    profileLinks: [{ title: "Website", url: "https://example.com" }],
    subscriptionStatus: "active",
    cancelAtPeriodEnd: false,
    planTier: 1,
    testBalance: 0,
    testSubscriptionStatus: "none",
    testPlanTier: 0,
    preferences: {
      preferredModels: {
        mainModel: "gpt-4o",
        programmerModel: "claude-3-opus",
        imageModel: "dall-e-3",
        imageModelSize: "1024x1024",
      },
      theme: "dark",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
        githubTools: false,
        githubReadOnly: false,
      },
      reasoningEffort: "",
    },
    ...overrides,
    billingProvider: overrides.billingProvider ?? "none",
  }
}

describe("AccountTabContent", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.userQuery.data = makeUser()
    mocks.userQuery.isLoading = false
    mocks.avatarURL = "https://example.com/avatar.png"
    mocks.persistentAvatarURL = "blob:account-avatar"
    mocks.persistentAvatarSource = undefined
    mocks.accountSessions = [
      {
        id: "default",
        uid: "user-123",
        email: "test@example.com",
        displayName: "Test User",
        photoURL: null,
        lastActiveAt: 1,
      },
    ]
    mocks.activeAccountID = "default"
    mocks.addAccount.mockReset()
    mocks.switchAccount.mockReset()
    mocks.removeAccount.mockReset()
    mocks.deleteProfileAvatar.mockReset()
    mocks.deleteProfileAvatar.mockResolvedValue({ ok: makeUser() })
    mocks.setDittoHandle.mockReset()
    mocks.setDittoHandle.mockResolvedValue({ handle: "updated_user" })
    mocks.updateProfileDetails.mockReset()
    mocks.updateProfileDetails.mockResolvedValue({ ok: makeUser() })
    mocks.updateUserName.mockReset()
    mocks.updateUserName.mockResolvedValue({ ok: makeUser() })
    mocks.uploadProfileAvatar.mockReset()
    mocks.uploadProfileAvatar.mockResolvedValue({ ok: makeUser() })
    mocks.isNativeIOS = false
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    sessionStorage.clear()
  })

  function renderAccount() {
    return render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountTabContent onLogout={vi.fn()} />
      </QueryClientProvider>
    ))
  }

  it("opens the profile form directly with visible labels and first-name focus", async () => {
    const onClose = vi.fn()
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor onClose={onClose} />
      </QueryClientProvider>
    ))
    const firstName = screen.getByRole("textbox", {
      name: "First name",
    }) as HTMLInputElement
    const lastName = screen.getByRole("textbox", {
      name: "Last name",
    }) as HTMLInputElement
    expect(firstName).toHaveValue("Test")
    expect(lastName).toHaveValue("User")
    expect(firstName.labels).toHaveLength(1)
    expect(lastName.labels).toHaveLength(1)
    expect(firstName.labels?.[0]).toBeVisible()
    expect(lastName.labels?.[0]).toBeVisible()
    await waitFor(() => expect(firstName).toHaveFocus())
    expect(
      screen.queryByRole("button", { name: "Edit profile" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("AI data sharing")).not.toBeInTheDocument()
    await fireEvent.input(firstName, { target: { value: "Unsaved draft" } })
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(mocks.updateUserName).not.toHaveBeenCalled()
    expect(mocks.updateProfileDetails).not.toHaveBeenCalled()
  })

  it("keeps profile controls read-only until display-name edit mode is active", async () => {
    renderAccount()

    expect(screen.getAllByText("test@example.com").length).toBeGreaterThan(1)
    expect(screen.getByText("@test_user")).toBeInTheDocument()
    expect(screen.getByText("Building useful tools.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Website" })).toHaveAttribute(
      "href",
      "https://example.com"
    )
    expect(screen.getByRole("button", { name: "Log out" })).toHaveAttribute(
      "type",
      "button"
    )
    const editProfileButton = screen.getByRole("button", {
      name: "Edit profile",
    })
    const websiteLink = screen.getByRole("link", { name: "Website" })
    expect(
      websiteLink.compareDocumentPosition(editProfileButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(editProfileButton).toHaveAttribute("title", "Edit profile")
    expect(editProfileButton).toHaveClass(
      "bg-primary",
      "text-primary-foreground",
      "min-h-11"
    )
    expect(screen.queryByText("Profile")).toBeNull()
    expect(screen.queryByAltText("Profile picture")).toBeNull()
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Save profile" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull()

    await fireEvent.click(editProfileButton)

    expect(screen.getByLabelText("Ditto handle")).toHaveValue("test_user")
    expect(screen.getByRole("button", { name: "Upload" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save profile" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
      "Building useful tools."
    )
    expect(screen.getByRole("button", { name: "Log out" })).toHaveAttribute(
      "type",
      "button"
    )
    expect(screen.getByRole("button", { name: "Remove link 1" })).toHaveClass(
      "h-11",
      "min-w-11",
      "px-3"
    )
  })

  it("separates account controls into flat settings groups", async () => {
    mocks.accountSessions = [
      ...mocks.accountSessions,
      {
        id: "backup",
        uid: "user-456",
        email: "backup@example.com",
        displayName: "Backup User",
        photoURL: null,
        lastActiveAt: 0,
      },
    ]

    const { container } = renderAccount()

    expect(
      screen.getByRole("heading", { name: "Identity and sign-in" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Signed-in accounts" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Public profile" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "AI data sharing" })
    ).toBeInTheDocument()
    expect(container.querySelectorAll(".settings-group")).toHaveLength(4)

    await fireEvent.click(
      screen.getByRole("button", { name: "Switch to Backup User" })
    )
    await waitFor(() =>
      expect(mocks.switchAccount).toHaveBeenCalledWith("backup")
    )

    await fireEvent.click(
      screen.getByRole("button", { name: "Remove Backup User" })
    )
    await waitFor(() =>
      expect(mocks.removeAccount).toHaveBeenCalledWith("backup")
    )
  })

  it("does not render profile links with unsafe URL schemes", async () => {
    mocks.userQuery.data = makeUser({
      profileLinks: [
        { title: "Website", url: "https://example.com" },
        { title: "Unsafe", url: "javascript:alert(1)" },
      ],
    })

    renderAccount()

    expect(screen.getByRole("link", { name: "Website" })).toHaveAttribute(
      "href",
      "https://example.com"
    )
    expect(screen.queryByRole("link", { name: "Unsafe" })).toBeNull()
  })

  it("uses the persistent avatar source for the account header", async () => {
    renderAccount()

    expect(mocks.persistentAvatarSource?.()).toBe(
      "https://example.com/profile-avatar.png"
    )
    const identity = screen.getByRole("region", {
      name: "Identity and sign-in",
    })
    const avatar = within(identity).getByAltText("")
    expect(avatar).toHaveAttribute("src", "blob:account-avatar")
    await fireEvent.error(avatar)
    expect(avatar).not.toBeInTheDocument()
    expect(within(identity).getByText("T")).toBeInTheDocument()
  })

  it("puts the privacy policy link on a separate legal links row", async () => {
    renderAccount()

    const version = screen.getByText(/^Version /)
    const privacyPolicy = screen.getByRole("link", { name: /Privacy Policy/ })

    expect(privacyPolicy).toHaveAttribute("href", "https://heyditto.ai/privacy")
    expect(screen.queryByRole("link", { name: /Terms of Service/ })).toBeNull()
    expect(screen.queryByRole("link", { name: /EULA/ })).toBeNull()
    expect(version.parentElement).not.toBe(privacyPolicy.parentElement)
  })

  it("shows native iOS legal links next to Privacy Policy", async () => {
    mocks.isNativeIOS = true

    renderAccount()

    const termsOfService = screen.getByRole("link", {
      name: /Terms of Service/,
    })
    const eula = screen.getByRole("link", { name: /EULA/ })
    const privacyPolicy = screen.getByRole("link", { name: /Privacy Policy/ })

    expect(termsOfService).toHaveAttribute("href", "https://heyditto.ai/terms/")
    expect(eula).toHaveAttribute(
      "href",
      "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
    )
    expect(termsOfService.parentElement).toBe(privacyPolicy.parentElement)
    expect(eula.parentElement).toBe(privacyPolicy.parentElement)
  })

  it("updates avatar controls from current user data after upload", async () => {
    mocks.userQuery.data = makeUser({ avatarURL: undefined })
    mocks.uploadProfileAvatar.mockImplementation(async () => {
      mocks.userQuery.data = makeUser({
        avatarURL: "https://cdn.example.com/avatar.png",
      })
      return { ok: mocks.userQuery.data }
    })
    const { container } = renderAccount()

    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))

    const removeButton = screen.getByRole("button", { name: "Remove" })
    expect(removeButton).toBeDisabled()

    const fileInput =
      container.querySelector<HTMLInputElement>('input[type="file"]')
    expect(fileInput).not.toBeNull()
    await fireEvent.change(fileInput!, {
      target: {
        files: [new File(["avatar"], "avatar.png", { type: "image/png" })],
      },
    })

    await waitFor(() => expect(removeButton).not.toBeDisabled())
  })

  it("allows editing from cached user data during a profile refresh", async () => {
    mocks.userQuery.data = makeUser()
    mocks.userQuery.isLoading = true

    renderAccount()

    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))

    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
      "Building useful tools."
    )
    expect(screen.getByLabelText("Link 1 title")).toHaveValue("Website")
  })

  it("identifies a whitespace-only first name on save and clears the error on correction", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const first = screen.getByLabelText("First name")
    await fireEvent.input(first, { target: { value: "   " } })
    expect(first).not.toHaveAttribute("aria-invalid")
    const save = screen.getByRole("button", { name: "Save profile" })
    save.focus()
    await fireEvent.click(save)
    expect(first).toHaveFocus()
    expect(first).toHaveAttribute("aria-invalid", "true")
    expect(first).toHaveAccessibleDescription("First name is required")
    expect(mocks.updateUserName).not.toHaveBeenCalled()
    await fireEvent.input(first, { target: { value: "Maya" } })
    expect(first).not.toHaveAttribute("aria-invalid")
    expect(first).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByText("First name is required")).toBeNull()
  })

  it("focuses an over-limit description before writing any profile changes", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: "Changed" },
    })
    const description = screen.getByLabelText("Description")
    await fireEvent.input(description, { target: { value: "x".repeat(281) } })
    const save = screen.getByRole("button", { name: "Save profile" })
    save.focus()
    await fireEvent.click(save)
    expect(description).toHaveFocus()
    expect(description).toHaveAccessibleDescription("281/280")
    expect(mocks.updateUserName).not.toHaveBeenCalled()
    expect(mocks.updateProfileDetails).not.toHaveBeenCalled()
  })

  it("keeps held submit from adding a line after description validation", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Description")
    await fireEvent.input(field, { target: { value: "x".repeat(281) } })
    const save = screen.getByRole("button", { name: "Save profile" })
    const enter = { key: "Enter" }
    const held = { ...enter, repeat: true }
    save.focus()
    await fireEvent.keyDown(save, enter)
    await fireEvent.click(save, { detail: 0 })
    expect(field).toHaveFocus()
    expect(await fireEvent.keyDown(field, held)).toBe(false)
    expect(await fireEvent.keyDown(field, { ...held, keyCode: 229 })).toBe(true)
    await fireEvent.keyUp(field, enter)
    expect(await fireEvent.keyDown(field, enter)).toBe(true)
    expect(await fireEvent.keyDown(field, held)).toBe(true)
  })

  it("flags an over-limit description on the field and its counter", async () => {
    renderAccount()

    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByRole("textbox", { name: "Description" })
    const counter = screen.getByTestId("settings-description-count")

    expect(field).not.toHaveAttribute("aria-invalid")
    expect(field).toHaveAttribute("aria-describedby", counter.id)
    expect(counter).toHaveClass("text-muted-foreground")
    expect(counter).not.toHaveClass("text-destructive")

    // Browsers enforce maxlength in UTF-16 units before the input event.
    const full = "🌱".repeat(280)
    const limit = (field as HTMLTextAreaElement).maxLength
    await fireEvent.input(field, { target: { value: full.slice(0, limit) } })
    expect(counter).toHaveTextContent("280/280")
    expect(field).not.toHaveAttribute("aria-invalid")

    await fireEvent.input(field, { target: { value: "x".repeat(289) } })

    expect(counter).toHaveTextContent("289/280")
    expect(counter).toHaveClass("text-destructive")
    expect(counter).not.toHaveClass("text-muted-foreground")
    expect(field).toHaveAttribute("aria-invalid", "true")
  })

  it.each(["First name", "Last name"])(
    "allows 255 Unicode code points in %s and blocks longer names (DITTO-4119)",
    async (name) => {
      renderAccount()
      await fireEvent.click(
        screen.getByRole("button", { name: "Edit profile" })
      )
      const field = screen.getByRole("textbox", { name }) as HTMLInputElement
      expect(screen.queryByTestId("settings-name-limit")).toBeNull()

      // Native maxlength clips UTF-16 units before the form can trim spaces.
      const paste = (value: string) =>
        fireEvent.input(field, {
          target: {
            value:
              field.maxLength < 0 ? value : value.slice(0, field.maxLength),
          },
        })
      const full = "𐐀".repeat(255)
      const padded = `  ${full}  `
      await paste(padded)
      expect(field).toHaveValue(padded)
      const hint = screen.getByTestId("settings-name-limit")
      expect(hint).toHaveTextContent("Use 255 characters or fewer.")
      expect(hint).toHaveClass("text-muted-foreground")
      expect(field).toHaveAttribute("aria-describedby", hint.id)
      expect(field).not.toHaveAttribute("aria-invalid")

      const overLimit = full + "𐐀"
      await paste(overLimit)
      expect(field).toHaveValue(overLimit)
      expect(field).toHaveAttribute("aria-invalid", "true")

      await fireEvent.input(field, { target: { value: "x".repeat(256) } })
      expect(field).toHaveAttribute("aria-invalid", "true")
      await fireEvent.click(
        screen.getByRole("button", { name: "Save profile" })
      )
      expect(mocks.updateUserName).not.toHaveBeenCalled()
      expect(field).toHaveFocus()
    }
  )

  it("keeps an over-limit saved name out of the request and points at the field", async () => {
    mocks.userQuery.data = makeUser({ lastName: "y".repeat(256) })
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const last = screen.getByRole("textbox", { name: "Last name" })
    const hint = screen.getByTestId("settings-name-limit")
    expect(hint).toHaveClass("text-destructive")
    expect(last).toHaveAttribute("aria-invalid", "true")

    await fireEvent.input(screen.getByRole("textbox", { name: "First name" }), {
      target: { value: "Changed" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    expect(mocks.updateUserName).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(last)
  })

  it("reports a failed name save through notifyError, never the raw error", async () => {
    const { toast } = await import("@/lib/toast")
    vi.mocked(toast.error).mockClear()
    mocks.notifyError.mockClear()
    const err = new DittoBackendError({
      status: 500,
      message: "pq: value too long for type character varying(255)",
    })
    mocks.updateUserName.mockResolvedValueOnce({ err })
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    await fireEvent.input(screen.getByRole("textbox", { name: "First name" }), {
      target: { value: "Changed" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))

    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError).toHaveBeenCalledWith(
      err,
      expect.any(Function),
      expect.objectContaining({ operation: "Couldn't update your name" })
    )
    expect(JSON.stringify(vi.mocked(toast.error).mock.calls)).not.toContain(
      "value too long"
    )
    expect(document.body.textContent).not.toContain("value too long")
  })

  it("preserves line breaks in the read-only profile description", async () => {
    mocks.userQuery.data = makeUser({
      profileDescription: "First line\nSecond line",
    })
    const { container } = renderAccount()

    const description = container.querySelector("[data-profile-description]")

    expect(description?.textContent).toBe("First line\nSecond line")
    expect(description).toHaveClass("whitespace-pre-wrap")
    expect(description).toHaveClass("break-words")
  })

  it("saves editable profile fields from the bottom action", async () => {
    renderAccount()

    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: "Updated" },
    })
    await fireEvent.input(screen.getByLabelText("Last name"), {
      target: { value: "Person" },
    })
    await fireEvent.input(screen.getByLabelText("Ditto handle"), {
      target: { value: "updated_user" },
    })
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Description" }),
      {
        target: { value: "Updated description." },
      }
    )

    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))

    await waitFor(() => {
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Updated",
        lastName: "Person",
      })
    })
    expect(mocks.setDittoHandle).toHaveBeenCalledWith("updated_user")
    expect(mocks.updateProfileDetails).toHaveBeenCalledWith({
      profileDescription: "Updated description.",
      profileLinks: [{ title: "Website", url: "https://example.com" }],
    })
    expect(
      screen.queryByRole("button", { name: "Save profile" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Edit profile" })
    ).toBeInTheDocument()
    expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
      firstName: "Updated",
      lastName: "Person",
      handle: "updated_user",
      profileDescription: "Updated description.",
      profileLinks: [{ title: "Website", url: "https://example.com" }],
    })
  })

  it("keeps edits made during a profile save for a second submission", async () => {
    const save = Promise.withResolvers<{ ok: User }>()
    mocks.updateUserName.mockReturnValueOnce(save.promise)
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("First name")
    await fireEvent.input(field, { target: { value: "First" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() => expect(mocks.updateUserName).toHaveBeenCalledOnce())
    await fireEvent.input(field, { target: { value: "Second" } })
    save.resolve({ ok: makeUser({ firstName: "First" }) })
    await waitFor(() =>
      expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
        firstName: "First",
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Saving" })).toBeNull()
    )
    expect(screen.getByLabelText("First name")).toHaveValue("Second")
    const retry = screen.getByRole("button", { name: "Save profile" })
    expect(retry).not.toBeDisabled()
    await fireEvent.click(retry)
    await screen.findByRole("button", { name: "Edit profile" })
    expect(mocks.updateUserName).toHaveBeenLastCalledWith({
      firstName: "Second",
      lastName: "User",
    })
  })

  it("wraps the full saved handle on narrow screens", async () => {
    const handle = "W".repeat(20)
    mocks.userQuery.data = makeUser({ handle, username: handle })
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    expect(screen.getByText(`@${handle}`)).toHaveClass(
      "[overflow-wrap:anywhere]"
    )
  })

  it("ignores a delayed handle refusal after the field changes", async () => {
    const save = Promise.withResolvers<{ handle: string }>()
    mocks.setDittoHandle.mockReturnValueOnce(save.promise)
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle")
    await fireEvent.input(field, { target: { value: "admin" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() =>
      expect(mocks.setDittoHandle).toHaveBeenCalledWith("admin")
    )
    await fireEvent.input(field, { target: { value: "updated_user" } })
    save.reject(
      new DittoBackendError({
        status: 400,
        code: "username_reserved",
        action: "fix_input",
        message: "username is reserved",
      })
    )
    const retry = await screen.findByRole("button", { name: "Save profile" })
    expect(field).toHaveValue("updated_user")
    expect(field).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByTestId("settings-handle-error")).toBeNull()
    await fireEvent.click(retry)
    await screen.findByRole("button", { name: "Edit profile" })
    expect(mocks.setDittoHandle).toHaveBeenLastCalledWith("updated_user")
  })

  it("shows a reserved handle inline in the app's words, never the raw HTTP error", async () => {
    const { toast } = await import("@/lib/toast")
    vi.mocked(toast.error).mockClear()
    mocks.setDittoHandle.mockRejectedValueOnce(
      new DittoBackendError({
        status: 400,
        code: "username_reserved",
        action: "fix_input",
        message: "username is reserved",
      })
    )
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle")
    await fireEvent.input(field, { target: { value: "admin" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))

    const alert = await screen.findByTestId("settings-handle-error")
    expect(alert).toHaveTextContent("That handle is reserved. Try another one.")
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAttribute("aria-describedby", alert.id)
    expect(document.body.textContent).not.toContain("HTTP 400")
    expect(document.body.textContent).not.toContain("username is reserved")
    for (const call of vi.mocked(toast.error).mock.calls) {
      expect(JSON.stringify(call)).not.toContain("username is reserved")
    }

    // Editing the handle clears the refusal.
    await fireEvent.input(field, { target: { value: "admin_two" } })
    expect(screen.queryByTestId("settings-handle-error")).toBeNull()
  })

  it("keeps the caret before the existing suffix after stripping @", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle") as HTMLInputElement
    field.value = "@rivera"
    field.setSelectionRange(1, 1)
    await fireEvent.input(field)
    expect(field.value).toBe("rivera")
    expect(field.selectionStart).toBe(0)
    expect(field.selectionEnd).toBe(0)
  })

  it("describes handle requirements before editing and after correcting an error", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle")
    const hint = "Use 3-20 letters, numbers, or underscores."
    expect(field).toHaveAccessibleDescription(hint)
    await fireEvent.input(field, { target: { value: "ab" } })
    expect(field).toHaveAccessibleDescription("Use at least 3 characters.")
    await fireEvent.input(field, { target: { value: "maya_2" } })
    expect(field).toHaveAccessibleDescription(hint)
  })

  it("validates the handle inline as you type and never saves a malformed one (DITTO-1766)", async () => {
    const { toast } = await import("@/lib/toast")
    vi.mocked(toast.error).mockClear()
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle") as HTMLInputElement

    for (const [value, reason] of [
      ["a b", "Use only letters, numbers, or underscores."],
      ["ab", "Use at least 3 characters."],
      ["a".repeat(21), "Use 20 characters or fewer."],
      ["hi!@#", "Use only letters, numbers, or underscores."],
    ] as const) {
      await fireEvent.input(field, { target: { value } })
      // Shown next to the field while typing, before any Save.
      expect(screen.getByTestId("settings-handle-error")).toHaveTextContent(
        reason
      )
      expect(field).toHaveAttribute("aria-invalid", "true")
    }

    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    expect(mocks.setDittoHandle).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)

    expect(field).not.toHaveAttribute("maxlength")
    await fireEvent.input(field, {
      target: { value: `   @${"b".repeat(21)}` },
    })
    expect(field.value).toBe("b".repeat(21))
    expect(field).toHaveAttribute("aria-invalid", "true")

    await fireEvent.input(field, {
      target: { value: `   @${"b".repeat(20)}` },
    })
    expect(field.value).toBe("b".repeat(20))
    expect(screen.queryByTestId("settings-handle-error")).toBeNull()
    expect(field).not.toHaveAttribute("aria-invalid", "true")
  })

  it("clears an earlier refusal when the same handle is saved again and fails for another reason", async () => {
    mocks.setDittoHandle
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 400,
          code: "username_reserved",
          action: "fix_input",
          message: "username is reserved",
        })
      )
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 500,
          message: "failed to set username",
        })
      )
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    const field = screen.getByLabelText("Ditto handle")
    await fireEvent.input(field, { target: { value: "admin" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await screen.findByTestId("settings-handle-error")

    // Save again without touching the field: the retry fails differently.
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() => expect(mocks.setDittoHandle).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.queryByTestId("settings-handle-error")).toBeNull()
    )
    expect(field).not.toHaveAttribute("aria-invalid", "true")
  })

  it("clears the invalid mark when an embedded retry of the same handle succeeds", async () => {
    mocks.setDittoHandle.mockRejectedValueOnce(
      new DittoBackendError({
        status: 409,
        code: "username_taken",
        action: "fix_input",
        message: "username is already taken",
      })
    )
    mocks.setDittoHandle.mockResolvedValueOnce({ handle: "freed_up" })
    // The embedded editor stays mounted after a save, so nothing but the
    // save path itself can clear a refusal shown by the previous attempt.
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const field = screen.getByLabelText("Ditto handle")
    await fireEvent.input(field, { target: { value: "freed_up" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await screen.findByTestId("settings-handle-error")
    expect(field).toHaveAttribute("aria-invalid", "true")

    // The handle became free: saving again, with no input event, succeeds.
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() => expect(mocks.setDittoHandle).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
        handle: "freed_up",
      })
    )
    expect(screen.getByLabelText("Ditto handle")).toBe(field)
    expect(screen.queryByTestId("settings-handle-error")).toBeNull()
    expect(field).not.toHaveAttribute("aria-invalid", "true")
  })

  it("keeps successful name changes and retries only the remaining profile fields", async () => {
    mocks.setDittoHandle.mockRejectedValueOnce(new Error("Handle is taken"))
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: "Updated" },
    })
    await fireEvent.input(screen.getByLabelText("Ditto handle"), {
      target: { value: "updated_user" },
    })
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Description" }),
      {
        target: { value: "Updated description." },
      }
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))

    await waitFor(() => expect(mocks.setDittoHandle).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save profile" })
      ).not.toBeDisabled()
    )
    expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
      firstName: "Updated",
      handle: "test_user",
      profileDescription: "Building useful tools.",
    })
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
      "Updated description."
    )
    expect(mocks.updateProfileDetails).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() =>
      expect(mocks.updateProfileDetails).toHaveBeenCalledOnce()
    )
    expect(mocks.updateUserName).toHaveBeenCalledOnce()
    expect(mocks.setDittoHandle).toHaveBeenCalledTimes(2)
    expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
      firstName: "Updated",
      handle: "updated_user",
      profileDescription: "Updated description.",
    })
  })

  it("enables Save profile and Reset changes only while the profile has unsaved edits", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const save = screen.getByRole("button", { name: "Save profile" })
    const reset = screen.getByRole("button", { name: "Reset changes" })
    expect(save).toBeDisabled()
    expect(reset).toBeDisabled()

    const description = screen.getByRole("textbox", { name: "Description" })
    await fireEvent.input(description, { target: { value: "Something new." } })
    expect(save).not.toBeDisabled()
    expect(reset).not.toBeDisabled()

    // Typing the saved value back is not an edit.
    await fireEvent.input(description, {
      target: { value: "Building useful tools." },
    })
    expect(save).toBeDisabled()
    expect(reset).toBeDisabled()

    // Whitespace around a name and an empty link row save nothing either.
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: " Test " },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Add" }))
    expect(save).toBeDisabled()
    expect(reset).toBeDisabled()

    await fireEvent.input(screen.getByLabelText("Link 1 URL"), {
      target: { value: "https://example.org" },
    })
    expect(save).not.toBeDisabled()
    await fireEvent.click(reset)
    await waitFor(() =>
      expect(screen.getByLabelText("Link 1 URL")).toHaveValue(
        "https://example.com"
      )
    )
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reset changes" })).toBeDisabled()
  })

  it.each([
    ["Portfolio", "  ", "URL"],
    [" ", "https://example.org", "title"],
    ["Portfolio", "example.org", "URL"],
  ])(
    "focuses the invalid %s / %s link after a blank row",
    async (title, url, field) => {
      render(() => (
        <QueryClientProvider client={queryClient}>
          <AccountProfileEditor embedded />
        </QueryClientProvider>
      ))
      const add = screen.getByRole("button", { name: "Add" })
      await fireEvent.click(add)
      await fireEvent.click(add)
      await fireEvent.input(screen.getByLabelText("Link 3 title"), {
        target: { value: title },
      })
      await fireEvent.input(screen.getByLabelText("Link 3 URL"), {
        target: { value: url },
      })
      const save = screen.getByRole("button", { name: "Save profile" })
      save.focus()
      await fireEvent.click(save)
      const invalid = screen.getByLabelText(`Link 3 ${field}`)
      expect(invalid).toHaveFocus()
      expect(invalid).toHaveAttribute("aria-invalid", "true")
      const message =
        title.trim() && url.trim()
          ? "Profile links must use http or https URLs"
          : "Each profile link needs a title and URL"
      expect(invalid).toHaveAccessibleDescription(message)
      expect(screen.getByText(message)).toBeVisible()
      await fireEvent.input(invalid, {
        target: {
          value: field === "title" ? "Portfolio" : " https://example.org ",
        },
      })
      expect(invalid).not.toHaveAttribute("aria-invalid", "true")
      expect(invalid).not.toHaveAttribute("aria-describedby")
      expect(screen.queryByText(message)).not.toBeInTheDocument()
    }
  )

  it("focuses a malformed link before a later incomplete link", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Add" }))
    const first = screen.getByLabelText("Link 1 URL")
    const second = screen.getByLabelText("Link 2 URL")
    await fireEvent.input(first, { target: { value: "example.org" } })
    await fireEvent.input(screen.getByLabelText("Link 2 title"), {
      target: { value: "Portfolio" },
    })
    const save = screen.getByRole("button", { name: "Save profile" })
    await fireEvent.click(save)
    expect(first).toHaveFocus()
    expect(first).toHaveAttribute("aria-invalid", "true")
    expect(second).not.toHaveAttribute("aria-invalid", "true")
    expect(first).toHaveAccessibleDescription(
      "Profile links must use http or https URLs"
    )
    expect(second).not.toHaveAttribute("aria-describedby")

    await fireEvent.input(first, { target: { value: "https://example.org" } })
    expect(first).not.toHaveAttribute("aria-describedby")
    expect(second).toHaveAccessibleDescription(
      "Each profile link needs a title and URL"
    )
    await fireEvent.click(save)
    expect(first).not.toHaveAttribute("aria-invalid", "true")
    expect(second).toHaveAttribute("aria-invalid", "true")
    expect(second).toHaveFocus()
  })

  it("blocks held Enter after link actions move focus without swallowing fresh Enter or line breaks", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const add = screen.getByRole("button", { name: "Add" })
    const held = { key: "Enter", repeat: true }
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove link 1" }),
      { detail: 0 }
    )
    expect(add).toHaveFocus()
    expect(await fireEvent.keyDown(add, held)).toBe(false)
    expect(await fireEvent.keyDown(add, { key: "Enter" })).toBe(true)
    await fireEvent.click(add, { detail: 0 })
    const title = screen.getByLabelText("Link 1 title")
    expect(title).toHaveFocus()
    expect(await fireEvent.keyDown(title, held)).toBe(false)
    expect(await fireEvent.keyDown(title, { key: "Enter" })).toBe(true)
    expect(await fireEvent.keyDown(title, { ...held, isComposing: true })).toBe(
      true
    )
    expect(await fireEvent.keyDown(title, { ...held, keyCode: 229 })).toBe(true)
    expect(
      await fireEvent.keyDown(screen.getByLabelText("Description"), held)
    ).toBe(true)
  })

  it("focuses each new profile link title from the keyboard, including the last slot", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const add = screen.getByRole("button", { name: "Add" })
    for (let n = 2; n <= 8; n++) {
      add.focus()
      await fireEvent.click(add, { detail: 0 })
      expect(screen.getByLabelText(`Link ${n} title`)).toHaveFocus()
    }
    expect(add).toBeDisabled()
  })

  it("moves focus to the next link, previous link, then Add after keyboard removal", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const add = screen.getByRole("button", { name: "Add" })
    await fireEvent.click(add)
    await fireEvent.click(add)
    const first = screen.getByLabelText("Link 1 title")
    const third = screen.getByLabelText("Link 3 title")
    const remove = async (n: number) => {
      const button = screen.getByRole("button", { name: `Remove link ${n}` })
      button.focus()
      await fireEvent.click(button, { detail: 0 })
    }
    await remove(2)
    expect(third).toHaveFocus()
    await remove(2)
    expect(first).toHaveFocus()
    await remove(1)
    expect(add).toHaveFocus()
  })

  it("does not open the software keyboard when tapping a profile link action", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Add" }), {
      detail: 1,
    })
    expect(screen.getByLabelText("Link 2 title")).not.toHaveFocus()
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove link 2" }),
      { detail: 1 }
    )
    expect(screen.getByLabelText("Link 1 title")).not.toHaveFocus()
  })

  it.each(["success", "error", "pointer", "moved"])(
    "handles embedded profile retry focus on %s",
    async (scenario) => {
      const [state, setState] = createSignal("error")
      const original = mocks.userQuery
      const query = {
        ...original,
        get isError() {
          return state() === "error"
        },
        get isSuccess() {
          return state() === "success"
        },
        refetch: () => setState("pending"),
      }
      mocks.userQuery = query
      onTestFinished(() => {
        mocks.userQuery = original
      })
      render(() => (
        <QueryClientProvider client={queryClient}>
          <button>Elsewhere</button>
          <AccountProfileEditor embedded />
        </QueryClientProvider>
      ))
      const retry = screen.getByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "pointer" ? 1 : 0 })
      expect(await screen.findByText("Loading profile…")).toBeInTheDocument()
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" })
      if (scenario === "moved") elsewhere.focus()
      setState(scenario === "error" ? "error" : "success")
      flush()
      const target =
        scenario === "error"
          ? await screen.findByRole("button", { name: "Try again" })
          : await screen.findByRole("textbox", { name: "First name" })
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      if (scenario === "moved") expect(elsewhere).toHaveFocus()
      else if (scenario === "pointer") expect(target).not.toHaveFocus()
      else expect(target).toHaveFocus()
    }
  )

  it("moves focus to the first profile field after Reset changes (DITTO-3864)", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    // The embedded editor does not steal focus when it first opens.
    expect(screen.getByLabelText("First name")).not.toHaveFocus()
    const description = screen.getByRole("textbox", { name: "Description" })
    await fireEvent.input(description, { target: { value: "Something new." } })
    const reset = screen.getByRole("button", { name: "Reset changes" })
    reset.focus()
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus")
    onTestFinished(() => focus.mockRestore())
    await fireEvent.click(reset)
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
        "Building useful tools."
      )
    )
    // Reset disables itself and remounts the form; focus must not fall to
    // the page body.
    await waitFor(() =>
      expect(screen.getByLabelText("First name")).toHaveFocus()
    )
    // Reset can be a full screen below the first field on a phone.
    expect(focus).toHaveBeenCalled()
    expect(focus.mock.calls.at(-1)?.[0]?.preventScroll).not.toBe(true)
    expect(screen.getByRole("button", { name: "Reset changes" })).toBeDisabled()
  })

  it("keeps unsaved edits while the person is elsewhere, until they save or reset (DITTO-3383)", async () => {
    const open = () =>
      render(() => (
        <QueryClientProvider client={queryClient}>
          <AccountProfileEditor embedded />
        </QueryClientProvider>
      ))
    const field = (name: string) => screen.getByRole("textbox", { name })
    const type = (name: string, value: string) =>
      fireEvent.input(field(name), { target: { value } })

    let page = open()
    const lastName = (field("Last name") as HTMLInputElement).value
    await type("First name", "Renamed")
    await type("Description", "Half written")
    await fireEvent.click(screen.getByRole("button", { name: /^Add/ }))
    await waitFor(() => expect(field("First name")).toHaveValue("Renamed"))
    page.unmount()

    page = open()
    expect(field("First name")).toHaveValue("Renamed")
    expect(field("Last name")).toHaveValue(lastName)
    expect(field("Description")).toHaveValue("Half written")
    expect(screen.getByRole("button", { name: "Save Profile" })).toBeEnabled()

    // Another account in this tab never sees them.
    expect(readProfileDraft("someone-else")).toEqual({})

    await fireEvent.click(screen.getByRole("button", { name: "Reset changes" }))
    await waitFor(() =>
      expect(field("Description")).toHaveValue("Building useful tools.")
    )
    page.unmount()
    page = open()
    expect(field("Description")).toHaveValue("Building useful tools.")

    await type("Description", "Saved text")
    await fireEvent.click(screen.getByRole("button", { name: "Save Profile" }))
    await waitFor(() => expect(mocks.updateProfileDetails).toHaveBeenCalled())
    await waitFor(() => expect(sessionStorage).toHaveLength(0))
  })

  it("ignores a stored draft it cannot read", () => {
    sessionStorage.setItem("ditto.profileDraft:broken", "{not json")
    sessionStorage.setItem(
      "ditto.profileDraft:wrong",
      JSON.stringify({ firstName: 7 })
    )
    expect(readProfileDraft("broken")).toEqual({})
    expect(readProfileDraft("wrong")).toEqual({})
  })

  it("keeps Cancel available in the standalone editor while Save waits for an edit", async () => {
    renderAccount()
    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled()
    const cancel = screen.getByRole("button", { name: "Cancel" })
    expect(cancel).not.toBeDisabled()
    await fireEvent.click(cancel)
    expect(
      screen.getByRole("button", { name: "Edit profile" })
    ).toBeInTheDocument()
  })

  it("uses the saved profile as the next baseline without remounting an embedded editor", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    const firstName = screen.getByLabelText("First name")
    await fireEvent.input(firstName, { target: { value: "Updated" } })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() =>
      expect(queryClient.getQueryData(["user", "user-123"])).toMatchObject({
        firstName: "Updated",
      })
    )
    // Wait for the save to settle: the button reads "Saving" while pending.
    await screen.findByRole("button", { name: "Save profile" })
    expect(screen.getByLabelText("First name")).toBe(firstName)
    // The saved name is the new baseline, so there is nothing left to save
    // or reset until the person edits again.
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reset changes" })).toBeDisabled()
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    expect(mocks.updateUserName).toHaveBeenCalledOnce()
    expect(mocks.setDittoHandle).not.toHaveBeenCalled()
    expect(mocks.updateProfileDetails).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "defers account switching and its success toast until leaving is allowed (%s)",
    async (allowed) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      const { toast } = await import("@/lib/toast")
      mocks.accountSessions = [
        ...mocks.accountSessions,
        {
          id: "backup",
          uid: "other",
          email: "backup@example.com",
          displayName: "Backup User",
          photoURL: null,
          lastActiveAt: 0,
        },
      ]
      mocks.switchAccount.mockClear()
      vi.mocked(toast.success).mockClear()
      renderAccount()
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      try {
        await fireEvent.click(
          screen.getByRole("button", { name: "Switch to Backup User" })
        )
        expect(mocks.switchAccount).not.toHaveBeenCalled()
        expect(toast.success).not.toHaveBeenCalled()
        resolve(allowed)
        await pending
        await Promise.resolve()
        expect(mocks.switchAccount).toHaveBeenCalledTimes(allowed ? 1 : 0)
        expect(toast.success).toHaveBeenCalledTimes(allowed ? 1 : 0)
      } finally {
        unregister()
      }
    }
  )

  it("hides both embedded profile avatar and initials while keeping controls", async () => {
    const { container } = render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    expect(
      container.querySelector(".studio-profile-form > div:first-child > span")
    ).toHaveAttribute("hidden")
    expect(screen.getByRole("button", { name: /Upload/ })).toBeInTheDocument()
  })

  it("allows saving a first-name-only profile", async () => {
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: "Peyton" },
    })
    await fireEvent.input(screen.getByLabelText("Last name"), {
      target: { value: "" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Peyton",
        lastName: "",
      })
    )
  })

  it("keeps a saved first-name-only profile on a description-only edit", async () => {
    mocks.userQuery.data = makeUser({ firstName: "River", lastName: "" })
    renderAccount()
    const identity = screen.getByRole("region", {
      name: "Identity and sign-in",
    })
    expect.soft(within(identity).queryByText("River")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Edit profile" }))
    expect(screen.getByLabelText("First name")).toHaveValue("River")
    expect.soft(screen.getByLabelText("Last name")).toHaveValue("")
    const save = screen.getByRole("button", { name: "Save profile" })
    expect.soft(save).toBeDisabled()
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Description" }),
      {
        target: { value: "Updated description." },
      }
    )
    await fireEvent.click(save)
    await waitFor(() =>
      expect(mocks.updateProfileDetails).toHaveBeenCalledOnce()
    )
    expect(mocks.updateUserName).not.toHaveBeenCalled()
  })

  it.each([undefined, "", "  "])(
    "prefills a missing first name (%j) without replacing a saved last name",
    async (firstName) => {
      mocks.userQuery.data = makeUser({ firstName, lastName: "Rivera" })
      render(() => (
        <QueryClientProvider client={queryClient}>
          <AccountProfileEditor embedded />
        </QueryClientProvider>
      ))
      expect(screen.getByLabelText("First name")).toHaveValue("Test")
      expect(screen.getByLabelText("Last name")).toHaveValue("Rivera")
      expect(
        screen.getByRole("button", { name: "Reset changes" })
      ).toBeDisabled()
      await fireEvent.input(screen.getByLabelText("Description"), {
        target: { value: "Updated description." },
      })
      await fireEvent.click(
        screen.getByRole("button", { name: "Save profile" })
      )
      await waitFor(() =>
        expect(mocks.updateProfileDetails).toHaveBeenCalledOnce()
      )
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Test",
        lastName: "Rivera",
      })
    }
  )

  it("persists an auth displayName when the backend profile name is still empty", async () => {
    mocks.authUser.displayName = "Peyton Spencer"
    mocks.userQuery.data = makeUser({ firstName: "", lastName: "" })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AccountProfileEditor embedded />
      </QueryClientProvider>
    ))
    expect(screen.getByLabelText("First name")).toHaveValue("Peyton")
    expect(screen.getByLabelText("Last name")).toHaveValue("Spencer")
    // Saving would persist the prefilled name, but resetting would show the
    // same fields again.
    expect(screen.getByRole("button", { name: "Reset changes" })).toBeDisabled()
    await fireEvent.click(screen.getByRole("button", { name: "Save profile" }))
    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith({
        firstName: "Peyton",
        lastName: "Spencer",
      })
    )
  })
})
