import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { ConfirmCancelledError } from "@/lib/confirmIdentity"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import { DittoBackendError } from "@/types/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccountMergePreview } from "@/api/accountMerge"

const ME = {
  uid: "uid-simplish",
  email: "hello@simplish.ai",
  displayName: "Christian Rodwell",
  photoURL: null,
}
const GMAIL = {
  id: "slot-gmail",
  uid: "uid-gmail",
  email: "christian@gmail.com",
  displayName: "Christian",
  photoURL: null,
  lastActiveAt: 1,
}

const state = vi.hoisted(() => ({
  me: {
    uid: "uid-simplish",
    email: "hello@simplish.ai" as string | null,
    displayName: "Christian Rodwell",
    photoURL: null,
  },
  preview: undefined as AccountMergePreview | undefined,
  previewFor: [] as string[],
  targetSpacesByUid: {} as Record<string, { appID: string; name: string }[]>,
  sessions: [] as unknown[],
  restored: {} as Record<string, unknown>,
  create: vi.fn(),
  approve: vi.fn(),
  removeAccount: vi.fn(async () => {}),
  switchAccount: vi.fn(async () => {}),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => state.me,
    accountSessions: () => state.sessions,
    activeAccountID: () => "default",
    addAccount: vi.fn(async () => {}),
    switchAccount: state.switchAccount,
    removeAccount: state.removeAccount,
  }),
}))
vi.mock("@/lib/firebase", () => ({
  restoreAccountSessionUser: async (id: string) => state.restored[id] ?? null,
}))
vi.mock("@solidjs/router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: state.notifyError,
}))
vi.mock("@/api/accountMerge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/accountMerge")>()),
  createAccountMerge: state.create,
  approveAccountMerge: state.approve,
}))
// The preview and the target's Spaces are reads; the run stays real so the
// create-then-approve sequence is what is under test.
vi.mock("@/hooks/useAccountMerge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAccountMerge")>()),
  useAccountMergePreview: (source: () => { uid: string } | null) => ({
    get data() {
      const side = source()
      if (side) state.previewFor.push(side.uid)
      return side ? state.preview : undefined
    },
    get isSuccess() {
      return !!source() && !!state.preview
    },
    isError: false,
    isRefetchError: false,
    refetch: vi.fn(),
  }),
  useMergeTargetSpaces: (target: () => { uid: string } | null) => ({
    get data() {
      const side = target()
      return side ? (state.targetSpacesByUid[side.uid] ?? []) : undefined
    },
    get isSuccess() {
      return !!target()
    },
    isError: false,
    isRefetchError: false,
  }),
  useAccountMergeRequests: () => ({
    data: { requests: [] },
    isSuccess: true,
    isError: false,
  }),
}))
// The real dialog stack, not a stand-in: the "Delete …?" confirmation has to
// win the top drawer from the open wizard, which a mocked Dialog cannot show
// (DITTO-2957 passed every test here while the confirmation never appeared).

import { AccountMergeWizard } from "./AccountMergeWizard"
import { blockerCopy, moveItems, spaceMergeEncryptionNote } from "./mergeParts"

// Plain English, with {{params}} filled in, as the app renders without a
// catalog.
const identityT = (key: string, params?: Record<string, string | number>) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (m, n: string) =>
        n in params ? String(params[n]) : m
      )
    : key

const summary = {
  memories: 842,
  subjects: 140,
  threads: 57,
  files: 23,
  agents: 1,
  sharedSubjects: 30,
  encrypted: false,
}

const gmailPreview = (
  overrides: Partial<AccountMergePreview> = {}
): AccountMergePreview => ({
  account: {
    uid: GMAIL.uid,
    email: GMAIL.email,
    displayName: GMAIL.displayName,
  },
  spaces: [
    { source: "main", appId: "", name: "Personal Space", main: true, summary },
  ],
  credits: 42_500_000_000,
  blockers: [],
  notMoved: [{ code: "connected_apps", count: 2 }],
  defaultPlan: {
    spaces: [
      {
        source: "main",
        action: "merge",
        into: "main",
        name: "Christian's personal space",
      },
    ],
  },
  ...overrides,
})

const requestFor = (status: "pending" | "running") => ({
  id: "req-1",
  source: { uid: GMAIL.uid, email: GMAIL.email, displayName: "" },
  target: { uid: ME.uid, email: ME.email, displayName: "" },
  plan: { spaces: [] },
  status,
  stage: status === "running" ? "data_moved" : "requested",
  role: "source" as const,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  result:
    status === "running" ? { spaces: [], credits: 42_500_000_000 } : undefined,
})

function renderWizard(
  open: () => boolean = () => true,
  onOpenChange: (open: boolean) => void = vi.fn()
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  // Dialogs portal into the top drawer root, as in the app.
  const root = document.createElement("div")
  root.id = "root"
  document.body.appendChild(root)
  return render(
    () => (
      <QueryClientProvider client={client}>
        <ConfirmationDialogProvider>
          <AccountMergeWizard open={open()} onOpenChange={onOpenChange} />
        </ConfirmationDialogProvider>
      </QueryClientProvider>
    ),
    { container: root }
  )
}

/** Submit the last step, then confirm the separate "Delete …?" dialog. */
async function submitAndConfirm(deleted: string) {
  await fireEvent.click(screen.getByTestId("merge-accounts-submit"))
  await fireEvent.click(
    await screen.findByRole("button", { name: `Delete ${deleted}` })
  )
}

const button = (name: RegExp | string) => screen.getByRole("button", { name })

async function toSpacesStep() {
  await fireEvent.click(screen.getByRole("radio", { name: /Christian/ }))
  flush()
  await fireEvent.click(button("Continue"))
  await waitFor(() =>
    expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
  )
}

beforeEach(() => {
  state.me = { ...ME }
  state.preview = gmailPreview()
  state.previewFor = []
  state.targetSpacesByUid = {}
  state.sessions = [{ id: "default", ...ME, lastActiveAt: 0 }, GMAIL]
  state.restored = {
    [GMAIL.id]: { uid: GMAIL.uid, email: GMAIL.email },
  }
  state.create.mockReset()
  state.approve.mockReset()
  state.removeAccount.mockClear()
  state.switchAccount.mockClear()
  state.notifyError.mockReset()
})
afterEach(() => {
  cleanup()
  flush()
  document.body.innerHTML = ""
})

describe("AccountMergeWizard", () => {
  it("needs the other account before continuing", async () => {
    renderWizard()
    expect(button("Continue")).toBeDisabled()
    await fireEvent.click(screen.getByRole("radio", { name: /Christian/ }))
    flush()
    expect(button("Continue")).toBeEnabled()
  })

  it("labels only the chosen account as deleted and says which one stays", async () => {
    renderWizard()
    // Nothing chosen: no account is marked for deletion yet.
    expect(screen.queryByText("Will be deleted")).not.toBeInTheDocument()
    expect(screen.queryByTestId("merge-delete-summary")).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole("radio", { name: /Christian/ }))
    flush()
    expect(screen.getAllByText("Will be deleted")).toHaveLength(1)
    const summary = screen.getByTestId("merge-delete-summary")
    expect(summary).toHaveTextContent(`${ME.email} keeps everything.`)
    expect(summary).toHaveTextContent(`${GMAIL.email} is deleted`)
  })

  it("reads the preview with the account being merged away", async () => {
    renderWizard()
    await toSpacesStep()
    expect(state.previewFor).toContain(GMAIL.uid)
    expect(state.previewFor).not.toContain(ME.uid)
    // Only a personal Space: the choice is combine or keep separate.
    expect(screen.getByTestId("merge-personal-combine")).toBeInTheDocument()
    expect(screen.getByTestId("merge-personal-keep")).toBeInTheDocument()
  })

  it("can't continue while the account has blockers", async () => {
    state.preview = gmailPreview({
      blockers: [
        { code: "retained_traffic_encrypted" },
        { code: "team_endpoints", count: 1 },
      ],
    })
    renderWizard()
    await toSpacesStep()
    expect(screen.getByTestId("merge-blockers")).toHaveTextContent(
      "It encrypts its retained AI traffic with its own key"
    )
    expect(screen.getByTestId("merge-blockers")).toHaveTextContent(
      "A team's inference endpoint saves into one of its Spaces"
    )
    expect(screen.getByTestId("merge-spaces-continue")).toBeDisabled()
  })

  it("says how to merge when the account has a Sovereign Vault", () => {
    const copy = blockerCopy(identityT as never, { code: "sovereign_vault" })
    expect(copy.title).toBe("It has a Sovereign Vault")
    expect(copy.fix).toContain("merge the other one into it instead")
  })

  // Encryption is one-way: no blocker may tell anyone to turn it off.
  it.each([
    "encrypted_spaces",
    "retained_traffic_encrypted",
    "team_encrypted_spaces",
    "encryption_unsupported",
    "encryption_changing",
    "encryption_key_unavailable",
    "encryption_unavailable",
    "private_chats",
  ])(
    "explains the %s blocker without asking to turn encryption off",
    (code) => {
      const copy = blockerCopy(identityT as never, { code })
      expect(copy.title).not.toBe(
        "Something needs attention before it can be merged"
      )
      expect(`${copy.title} ${copy.fix}`.toLowerCase()).not.toMatch(
        /turn (off|their) encryption|turn encryption off|disable encryption/
      )
    }
  )

  it("says an encrypted Space stays encrypted, and so does what it joins", () => {
    const encrypted = { ...summary, encrypted: true }
    const items = moveItems(identityT as never, {
      spaces: [
        { source: "main", appId: "", name: "", main: true, summary: encrypted },
        {
          source: "work",
          appId: "work",
          name: "Work",
          main: false,
          summary: encrypted,
        },
        {
          source: "notes",
          appId: "notes",
          name: "Notes",
          main: false,
          summary,
        },
      ],
      choiceFor: (source) =>
        source === "main"
          ? { action: "merge", into: "main" }
          : { action: "move" },
      intoName: () => "Taylor's personal Space",
      credits: 0,
    })
    expect(items[0].detail).toContain(
      "Stays encrypted. Taylor's personal Space will be encrypted too."
    )
    expect(items[1].detail).toContain("Stays encrypted.")
    expect(items[1].detail).not.toContain("will be encrypted too")
    expect(items[2].detail).not.toContain("encrypted")
  })

  it("warns in the Space merge preview that the target ends up encrypted", () => {
    expect(
      spaceMergeEncryptionNote(
        identityT as never,
        { encrypted: true },
        "Work",
        "your personal Space"
      )
    ).toBe(
      "Work is encrypted and stays encrypted, so your personal Space is encrypted after the merge too. Encryption can't be turned off."
    )
    expect(
      spaceMergeEncryptionNote(
        identityT as never,
        { encrypted: false },
        "Work",
        "your personal Space"
      )
    ).toBeUndefined()
  })

  it("enables the merge once the source email is typed, in any case", async () => {
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    const submit = screen.getByTestId("merge-accounts-submit")
    expect(submit).toBeDisabled()
    expect(screen.getByTestId("merge-deletion-warning")).toHaveTextContent(
      `${GMAIL.email} will be permanently deleted`
    )
    const input = screen.getByTestId("merge-confirm-email")
    await fireEvent.input(input, { target: { value: "christian@gmail.co" } })
    flush()
    expect(submit).toBeDisabled()
    await fireEvent.input(input, {
      target: { value: "  CHRISTIAN@Gmail.com " },
    })
    flush()
    expect(submit).toBeEnabled()
  })

  it("with both accounts here, creates as the source and approves as the target", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ ok: requestFor("running") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-done")).toBeInTheDocument()
    )
    const [sourceUser, body] = state.create.mock.calls[0]
    expect(sourceUser).toMatchObject({ uid: GMAIL.uid })
    expect(body).toMatchObject({
      targetUid: ME.uid,
      targetEmail: ME.email,
      confirmEmail: GMAIL.email,
      plan: { spaces: [{ source: "main", action: "merge", into: "main" }] },
    })
    const [targetUser, id, confirm] = state.approve.mock.calls[0]
    expect(targetUser).toMatchObject({ uid: ME.uid })
    expect(id).toBe("req-1")
    expect(confirm).toBe(GMAIL.email)
    // The merged-away account leaves this device's account switcher.
    await waitFor(() =>
      expect(state.removeAccount).toHaveBeenCalledWith(GMAIL.id)
    )
  })

  it("merges only after the person agrees to lose private chats elsewhere", async () => {
    state.preview = gmailPreview({
      notMoved: [{ code: "own_private_chats", count: 2 }],
    })
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ ok: requestFor("running") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    expect(screen.getByTestId("merge-step-review")).toHaveTextContent(
      "Your private chats in 2 Spaces you don't own"
    )
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    const submit = screen.getByTestId("merge-accounts-submit")
    expect(submit).toBeDisabled()
    const agree = screen.getByTestId("merge-confirm-private-chats")
    expect(agree).not.toBeChecked()
    await fireEvent.click(agree)
    flush()
    expect(submit).toBeEnabled()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() => expect(state.create).toHaveBeenCalled())
    expect(state.create.mock.calls[0][1]).toMatchObject({
      confirmDeletesPrivateChats: true,
    })
  })

  it("doesn't ask about private chats when none are lost", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ ok: requestFor("running") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    expect(screen.queryByTestId("merge-confirm-private-chats")).toBeNull()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() => expect(state.create).toHaveBeenCalled())
    expect(state.create.mock.calls[0][1]).toMatchObject({
      confirmDeletesPrivateChats: false,
    })
  })

  it("with only this account here, requests the merge and waits for approval", async () => {
    state.preview = {
      ...gmailPreview(),
      account: { uid: ME.uid, email: ME.email, displayName: ME.displayName },
    }
    state.create.mockResolvedValue({
      ok: {
        ...requestFor("pending"),
        source: { uid: ME.uid, email: ME.email, displayName: "" },
        target: { uid: "", email: "other@work.com", displayName: "" },
      },
    })
    renderWizard()
    expect(screen.getByTestId("merge-general-hint")).toHaveTextContent(
      /encryption set up/i
    )
    expect(screen.getByTestId("merge-general-hint")).toHaveTextContent(
      /running deletion/i
    )
    await fireEvent.click(
      screen.getByRole("radio", { name: /^The other account/ })
    )
    flush()
    await fireEvent.click(
      screen.getByRole("radio", { name: /isn't signed in here/ })
    )
    flush()
    await fireEvent.input(screen.getByPlaceholderText(/Email of the account/), {
      target: { value: "other@work.com" },
    })
    flush()
    await fireEvent.click(button("Continue"))
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
    )
    expect(state.previewFor).toContain(ME.uid)
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: ME.email },
    })
    flush()
    expect(screen.getByTestId("merge-accounts-submit")).toHaveTextContent(
      "Request merge"
    )
    // A request deletes nothing until the other account approves, and the
    // confirmation says so instead of "Delete …".
    await fireEvent.click(screen.getByTestId("merge-accounts-submit"))
    expect(
      await screen.findByText(/other@work\.com is asked to approve/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: `Delete ${ME.email}` })
    ).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Send merge request" })
    )
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-waiting")).toHaveTextContent(
        "Request sent to other@work.com. If this account exists, the request is waiting there for 24 hours. Check the spelling."
      )
    )
    expect(state.create.mock.calls[0][1]).toMatchObject({
      targetEmail: "other@work.com",
    })
    expect(state.approve).not.toHaveBeenCalled()
    expect(state.removeAccount).not.toHaveBeenCalled()
  })

  it("keeps everything when the create is refused", async () => {
    state.create.mockResolvedValue({ err: new Error("refused") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(state.approve).not.toHaveBeenCalled()
    expect(state.removeAccount).not.toHaveBeenCalled()
    expect(screen.getByTestId("merge-step-review")).toBeInTheDocument()
  })

  it("asks which account is deleted before merging, and does nothing if cancelled", async () => {
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await fireEvent.click(screen.getByTestId("merge-accounts-submit"))
    expect(
      await screen.findByText(`Delete ${GMAIL.displayName}?`)
    ).toBeInTheDocument()
    expect(state.create).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(state.create).not.toHaveBeenCalled()
    expect(screen.getByTestId("merge-step-review")).toBeInTheDocument()
  })

  it("says to wait and keeps the request when the target is still saving memories", async () => {
    // The timing window QA could not hit: approval answers 409
    // account_merge_saving while a memory sync is running.
    const saving = new DittoBackendError({
      status: 409,
      code: "account_merge_saving",
      action: "wait",
      message:
        "Ditto is still saving this account's latest memories. Try again in a minute.",
      ref: "ref-saving",
    })
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ err: saving })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    const shown = toUserFacingError(state.notifyError.mock.calls[0][0])
    expect(shown).toMatchObject({ action: "wait", retryable: true })
    expect(state.removeAccount).not.toHaveBeenCalled()
    // Still on the last step, now offering to approve the same request again.
    expect(screen.getByTestId("merge-step-review")).toBeInTheDocument()
    expect(screen.getByTestId("merge-accounts-submit")).toHaveTextContent(
      "Approve merge"
    )
  })

  it("keeps the request and stays quiet when the person closes the confirmation", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ err: new ConfirmCancelledError() })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() =>
      expect(screen.getByTestId("merge-accounts-submit")).toHaveTextContent(
        "Approve merge"
      )
    )
    expect(state.notifyError).not.toHaveBeenCalled()
    expect(screen.queryByText(/Something went wrong/)).toBeNull()
  })

  it("shows the delete confirmation over the open wizard and returns to it on cancel", async () => {
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await fireEvent.click(screen.getByTestId("merge-accounts-submit"))
    // DITTO-2957: this confirmation waited for the wizard to close and never
    // appeared, so the button did nothing.
    expect(
      await screen.findByRole("dialog", {
        name: `Delete ${GMAIL.displayName}?`,
      })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    // Back on the last step with the typed email kept; nothing ran.
    await waitFor(() =>
      expect(screen.getByTestId("merge-confirm-email")).toHaveValue(GMAIL.email)
    )
    expect(state.create).not.toHaveBeenCalled()
  })

  it("says why in the wizard when the merge is refused", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({
      err: new DittoBackendError({
        status: 409,
        code: "account_merge_saving",
        action: "wait",
        message: "internal",
        ref: "ref-saving",
      }),
    })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    const notice = await screen.findByTestId("merge-run-notice")
    expect(notice).toHaveTextContent("still saving")
    // Leaving the step ends the notice; coming back starts clean.
    await fireEvent.click(screen.getByRole("button", { name: "Back" }))
    flush()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    expect(screen.getByTestId("merge-step-review")).toBeInTheDocument()
    expect(screen.queryByTestId("merge-run-notice")).toBeNull()
  })

  it("forgets the notice when the wizard closes to export a copy", async () => {
    // Export a copy first closes the wizard on the last step and reopening
    // restores the plan straight to that step, so only closing can end the
    // notice from the refused request.
    state.preview = {
      ...gmailPreview(),
      account: { uid: ME.uid, email: ME.email, displayName: ME.displayName },
    }
    state.create.mockResolvedValue({
      err: new DittoBackendError({
        status: 409,
        code: "account_merge_saving",
        action: "wait",
        message: "internal",
        ref: "ref-saving",
      }),
    })
    const [open, setOpen] = createSignal(true)
    renderWizard(open, setOpen)
    await fireEvent.click(
      screen.getByRole("radio", { name: /^The other account/ })
    )
    flush()
    await fireEvent.click(
      screen.getByRole("radio", { name: /isn't signed in here/ })
    )
    flush()
    await fireEvent.input(screen.getByPlaceholderText(/Email of the account/), {
      target: { value: "other@work.com" },
    })
    flush()
    await fireEvent.click(button("Continue"))
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
    )
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: ME.email },
    })
    flush()
    await fireEvent.click(screen.getByTestId("merge-accounts-submit"))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Send merge request" })
    )
    await screen.findByTestId("merge-run-notice")
    await fireEvent.click(screen.getByTestId("merge-export-first"))
    flush()
    expect(open()).toBe(false)
    setOpen(true)
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-review")).toBeInTheDocument()
    )
    expect(screen.queryByTestId("merge-run-notice")).toBeNull()
  })

  it("resets a stale target Space choice when switching target accounts", async () => {
    const WORK = {
      id: "slot-work",
      uid: "uid-work",
      email: "christian@work.com",
      displayName: "Work Account",
      photoURL: null,
      lastActiveAt: 2,
    }
    state.sessions = [{ id: "default", ...ME, lastActiveAt: 0 }, GMAIL, WORK]
    state.restored = {
      [GMAIL.id]: { uid: GMAIL.uid, email: GMAIL.email },
      [WORK.id]: { uid: WORK.uid, email: WORK.email },
    }
    state.targetSpacesByUid = {
      [GMAIL.uid]: [{ appID: "gmail-projects", name: "Gmail Projects" }],
      [WORK.uid]: [{ appID: "work-projects", name: "Work Projects" }],
    }
    state.preview = gmailPreview({
      account: { uid: ME.uid, email: ME.email, displayName: ME.displayName },
      spaces: [
        {
          source: "main",
          appId: "",
          name: "Personal Space",
          main: true,
          summary,
        },
        {
          source: "app-notes",
          appId: "app-notes",
          name: "My Notes",
          main: false,
          summary,
        },
      ],
      defaultPlan: {
        spaces: [
          {
            source: "main",
            action: "merge",
            into: "main",
            name: "Christian Rodwell's personal Space",
          },
          { source: "app-notes", action: "move" },
        ],
      },
    })

    renderWizard()
    // Merge this account INTO another account (direction = "out")
    await fireEvent.click(
      screen.getByRole("radio", { name: /^The other account/ })
    )
    flush()
    await fireEvent.click(screen.getByRole("radio", { name: /Christian/ }))
    flush()
    await fireEvent.click(button("Continue"))
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
    )
    // Choose "Combine with a Space there" for My Notes, then pick Gmail Projects
    await fireEvent.click(
      screen.getByRole("radio", { name: /Combine with a Space there/ })
    )
    flush()
    const gmailSpaceRadio = screen.getByRole("radio", {
      name: /Gmail Projects/,
    })
    await fireEvent.click(gmailSpaceRadio)
    flush()
    expect(gmailSpaceRadio).toBeChecked()

    // Go back and switch target to Work Account
    await fireEvent.click(button("Back"))
    flush()
    await fireEvent.click(screen.getByRole("radio", { name: /Work Account/ }))
    flush()
    await fireEvent.click(button("Continue"))
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
    )

    // Stale "gmail-projects" was reset to "main", so Work Account's personal
    // Space radio is selected rather than leaving no radio checked.
    const notesSection = within(screen.getByTestId("merge-space-app-notes"))
    const workPersonalRadio = notesSection.getByRole("radio", {
      name: /Work Account's personal Space/,
    })
    expect(workPersonalRadio).toBeChecked()
    expect(
      notesSection.getByRole("radio", { name: /Work Projects/ })
    ).not.toBeChecked()
  })

  it("clears the typed confirmation when switching accounts or direction", async () => {
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    expect(screen.getByTestId("merge-confirm-email")).toHaveValue(GMAIL.email)

    // Go back to accounts and flip direction
    await fireEvent.click(button("Back"))
    flush()
    await fireEvent.click(button("Back"))
    flush()
    await fireEvent.click(
      screen.getByRole("radio", { name: /^The other account/ })
    )
    flush()
    state.preview = gmailPreview({
      account: { uid: ME.uid, email: ME.email, displayName: ME.displayName },
    })
    await fireEvent.click(button("Continue"))
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-spaces")).toBeInTheDocument()
    )
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    expect(screen.getByTestId("merge-confirm-email")).toHaveValue("")
  })

  it("clears pendingRequestId when approve returns account_merge_status_unavailable", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({
      err: new DittoBackendError({
        status: 500,
        code: "account_merge_status_unavailable",
        message: "internal",
        ref: "ref-unavail",
      }),
    })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    const notice = await screen.findByTestId("merge-run-notice")
    expect(notice).toHaveTextContent(
      "The merge went through, but its status couldn't be loaded"
    )
    // Toast notification keeps the status-unavailable title rather than
    // overriding it with a contradictory "Couldn't merge the accounts" title.
    expect(state.notifyError).toHaveBeenCalled()
    const [notifiedErr, , notifiedOpts] = state.notifyError.mock.calls[0]
    expect(notifiedOpts?.operation).toBeUndefined()
    expect(toUserFacingError(notifiedErr, undefined, notifiedOpts).title).toBe(
      "The merge went through, but its status couldn't be loaded"
    )
    // Should not stay stuck on "Approve merge" for an already-committed request.
    expect(screen.getByTestId("merge-accounts-submit")).not.toHaveTextContent(
      "Approve merge"
    )
  })

  it("includes the target session email when auth.user().email is null", async () => {
    state.me = { ...ME, email: null }
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ ok: requestFor("running") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-done")).toBeInTheDocument()
    )
    expect(state.create.mock.calls[0][1]).toMatchObject({
      targetUid: ME.uid,
      targetEmail: ME.email,
    })
  })

  it("shows planned items under Moving when async approve returns stage '' without result", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({
      ok: {
        ...requestFor("running"),
        stage: "",
        result: undefined,
      },
    })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() =>
      expect(screen.getByTestId("merge-step-done")).toBeInTheDocument()
    )
    expect(screen.getByTestId("merge-done-moving")).toHaveTextContent(
      "Personal Space"
    )
    expect(screen.queryByTestId("merge-done-moved")).toBeNull()
  })

  it("shows Connection interrupted instead of You're offline on fetch failure while online", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({ err: new TypeError("Failed to fetch") })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    const notice = await screen.findByTestId("merge-run-notice")
    expect(notice).toHaveTextContent("Connection interrupted")
    expect(notice).not.toHaveTextContent("You're offline")
  })

  it("keeps moved items visible when a merge fails after moving data", async () => {
    state.create.mockResolvedValue({ ok: requestFor("pending") })
    state.approve.mockResolvedValue({
      ok: {
        ...requestFor("running"),
        status: "failed",
        stage: "data_moved",
        errorCode: "finish_failed",
      },
    })
    renderWizard()
    await toSpacesStep()
    await fireEvent.click(screen.getByTestId("merge-spaces-continue"))
    flush()
    await fireEvent.input(screen.getByTestId("merge-confirm-email"), {
      target: { value: GMAIL.email },
    })
    flush()
    await submitAndConfirm(GMAIL.displayName)
    await waitFor(() =>
      expect(screen.getByTestId("merge-done-failed")).toBeInTheDocument()
    )
    expect(screen.getByTestId("merge-done-moved")).toHaveTextContent("$42.50")
  })
})
