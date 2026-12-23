import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SkillImportCard } from "./SkillImportCard"
import { SkillImportSchema } from "./skillImportCardProtocol"

const mocks = vi.hoisted(() => ({
  uid: (): string => "user-1",
  isCurrentPrincipal: vi.fn(() => true),
  graph: () => ({ ready: true, canWrite: true, kgID: "" }),
  copy: vi.fn(),
  appliedAccountScope: () => "0:user-1",
  editingMessage: vi.fn(() => null),
  message: vi.fn(() => "Notes"),
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  fetch: vi.fn(),
  errors: vi.fn(),
  run: vi.fn(),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => mocks,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    accountScopedStateVersion: () => 0,
    user: () => ({ uid: mocks.uid() }),
    isCurrentPrincipal: mocks.isCurrentPrincipal,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph(),
}))
vi.mock("@/lib/fetchDittoAPI", async (original) => ({
  ...(await original<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: mocks.fetch,
}))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: mocks.copy }))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.errors }))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({ isSuccess: true, data: { automations: [] } }),
  useSetAutomationEnabled: () => ({}),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRunRecipeNow: () => ({ mutate: mocks.run }),
  useDeleteRecipe: () => ({}),
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({
    isSuccess: true,
    data: { recipes: [{ id: "r1", name: "Weekly report" }] },
  }),
}))
vi.mock("@/components/workflows/InlineRunStatus", () => ({
  InlineRunStatus: () => <p>Running</p>,
}))

const receipt = {
  kind: "skill_imported",
  status: "created",
  type: "skill",
  name: "weekly-report",
  source:
    "https://github.com/example/work/blob/main/SKILL.md?private=value#part",
  invocation: "/weekly-report",
  agentId: "main",
  kgId: "user_memories_user-1",
  revision: 7,
}
const skill = {
  name: receipt.name,
  description: "Summarize a week",
  markdown: "Write a weekly report.",
  enabled: true,
  requiredApps: [],
}
const other = { ...skill, name: "other" }
const catalog = {
  scope: { userId: "user-1", agentId: "main", kgId: receipt.kgId },
  revision: 7,
  skills: [other, skill],
}

function mount(extra: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  for (const uid of ["user-1", "other-user"]) {
    client.setQueryData(["threadSkills", "t1", "", uid], catalog)
    client.setQueryData(["recipes", "", uid], { recipes: [] })
  }
  const saved = SkillImportSchema.parse({ ...receipt, ...extra })
  render(() => (
    <QueryClientProvider client={client}>
      <SkillImportCard receipt={saved} />
    </QueryClientProvider>
  ))
  return client
}

describe("chat skill imports", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.uid = () => "user-1"
    mocks.graph = () => ({ ready: true, canWrite: true, kgID: "" })
    mocks.fetch.mockResolvedValue(catalog)
  })

  it("offers the owner sharing from a custom agent in a team space", () => {
    mocks.graph = () => ({ ready: true, canWrite: true, kgID: "team" })
    mount({
      agentId: "analyst",
      kgId: "team",
      owner: "user-1",
      folderId: "7db2bc50-e317-48e2-8373-9ed74cf4fee2",
    })
    expect(screen.getByRole("button", { name: "Manage sharing" })).toBeTruthy()
  })

  it("only accepts complete saves, including a workflow id for run actions", () => {
    for (const patch of [
      { status: "failed" },
      { type: "workflow" },
      { invocation: " " },
      { source: null },
    ])
      expect(
        SkillImportSchema.safeParse({ ...receipt, ...patch }).success
      ).toBe(false)
  })

  it("prefills once, preserves notes and focuses without running", async () => {
    const client = mount({ limitations: ["No tools added."] })
    expect(screen.getByText("Checking skill…")).toBeTruthy()
    expect(screen.queryByText("Copy command")).toBeNull()
    const button = await screen.findByRole("button", { name: "Use in chat" })
    fireEvent.click(button)
    expect(mocks.setMessage).toHaveBeenCalledWith("/weekly-report Notes")
    mocks.message.mockReturnValueOnce("/weekly-report Notes")
    fireEvent.click(button)
    expect(mocks.setMessage).toHaveBeenCalledTimes(1)
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(2)
    expect(mocks.run).not.toHaveBeenCalled()
    expect(mocks.copy).not.toHaveBeenCalled()
    expect(
      client.getQueryState(["threadSkills", "t1", "", "user-1"])?.isInvalidated
    ).toBe(true)
    expect(
      client.getQueryState(["threadSkills", "t1", "", "other-user"])
        ?.isInvalidated
    ).toBe(false)
    expect(screen.getByText("No tools added.").closest("details")).toBeNull()
  })

  it("leaves room for input without enabling a skill or sending", async () => {
    mocks.message.mockReturnValueOnce("")
    mount()
    fireEvent.click(await screen.findByRole("button", { name: "Use in chat" }))
    expect(mocks.setMessage).toHaveBeenCalledWith("/weekly-report ")
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it("retries a failed catalog check without modifying the draft", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("offline"))
    mount()
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(
      screen.queryByText("This skill is unavailable in this chat.")
    ).toBeNull()
    fireEvent.click(retry)
    expect(await screen.findByText("Use in chat")).toBeTruthy()
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.setMessage).not.toHaveBeenCalled()
  })

  it("keeps disabled skills out of the composer", async () => {
    mocks.fetch.mockResolvedValue({
      ...catalog,
      skills: [{ ...skill, enabled: false }],
    })
    mount()
    await screen.findByText("Undo import")
    expect(screen.queryByText("Use in chat")).toBeNull()
    expect(mocks.setMessage).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    "checks folder precedence when shadowed=%s",
    async (shadowed) => {
      const id = "7db2bc50-e317-48e2-8373-9ed74cf4fee2"
      mocks.fetch.mockResolvedValue({
        ...catalog,
        skills: shadowed ? [skill] : [],
        folders: [
          {
            id,
            owner: "user-1",
            home: receipt.kgId,
            revision: 7,
            files: {},
            skill: { ...skill },
          },
        ],
      })
      mount({ folderId: id, owner: "user-1" })
      await screen.findByText("Undo import")
      expect(!!screen.queryByText("Use in chat")).toBe(!shadowed)
      expect(screen.queryByText("Copy command")).toBeNull()
    }
  )

  it("copies the exact command without sending a prompt or running anything", async () => {
    mocks.graph = () => ({ ready: true, canWrite: false, kgID: "" })
    mocks.copy.mockResolvedValueOnce(true)
    mount()
    expect(screen.getByText(/SKILL.md/)).not.toHaveTextContent("private")
    expect(screen.queryByRole("link")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Copy command" }))
    expect(await screen.findByText("Copied")).toBeTruthy()
    expect(mocks.copy).toHaveBeenCalledWith("/weekly-report")
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it.each([receipt.kgId, ""])(
    "undo removes just this skill at its saved revision (storage %s)",
    async (kgId) => {
      const current = { ...catalog, scope: { ...catalog.scope, kgId } }
      const next = { ...current, skills: [other], revision: 8 }
      mocks.fetch.mockResolvedValueOnce(current).mockResolvedValue(next)
      mount()
      const undo = await screen.findByRole("button", { name: "Undo import" })
      fireEvent.click(undo)
      expect(await screen.findByText("Skill removed")).toBeTruthy()
      expect(mocks.fetch).toHaveBeenCalledWith(
        "/api/v5/chat-agents/main/skills?kg=",
        expect.anything(),
        expect.objectContaining({
          method: "PUT",
          body: { revision: 7, skills: [other] },
        })
      )
      expect(screen.queryByText("Copy command")).toBeNull()
    }
  )

  it.each([
    { ...catalog, revision: 8 },
    { ...catalog, scope: { ...catalog.scope, userId: "someone-else" } },
    { ...catalog, scope: { ...catalog.scope, kgId: "app_another" } },
    { ...catalog, scope: { ...catalog.scope, agentId: "another" } },
  ])(
    "withholds undo on a different revision, owner, workspace or agent",
    async (current) => {
      mocks.fetch.mockResolvedValue(current)
      const client = mount()
      await waitFor(() =>
        expect(
          client.getQueryState(["agentSkills", "main", "", "user-1"])?.status
        ).toBe("success")
      )
      flush()
      expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull()
      expect(mocks.fetch).toHaveBeenCalledTimes(1)
    }
  )

  it("drops undo after an account change", async () => {
    const [uid, setUid] = createSignal("user-1")
    mocks.uid = uid
    mount()
    expect(
      await screen.findByRole("button", { name: "Undo import" })
    ).toBeTruthy()
    setUid("other-user")
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull()
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    "a refetch between click and undo only warns the original user (switch account: %s)",
    async (switchAccount) => {
      const [uid, setUid] = createSignal("user-1")
      mocks.uid = uid
      const client = mount()
      const undo = await screen.findByRole("button", { name: "Undo import" })
      const gate = Promise.withResolvers<void>()
      client.getMutationCache().config.onMutate = () => gate.promise
      fireEvent.click(undo)

      const latest = Promise.withResolvers<typeof catalog>()
      mocks.fetch.mockReturnValueOnce(latest.promise)
      const refresh = client.refetchQueries({ queryKey: ["agentSkills"] })
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull()
      )
      if (switchAccount) {
        setUid("other-user")
        flush()
      }
      gate.resolve()
      await waitFor(() => expect(client.isMutating()).toBe(0))
      latest.resolve({ ...catalog, revision: 8 })
      await refresh

      expect(
        mocks.fetch.mock.calls.filter((call) => call[2]?.method === "PUT")
      ).toHaveLength(0)
      expect(screen.queryByText("Skill removed")).toBeNull()
      if (switchAccount) expect(mocks.errors).not.toHaveBeenCalled()
      else
        expect(mocks.errors).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ code: "conflict" }),
          expect.anything(),
          expect.objectContaining({
            operation: "Couldn't verify the saved version of this skill",
          })
        )
    }
  )

  it("replaces a catalog read started just before a stale undo click", async () => {
    const client = mount()
    const undo = await screen.findByRole("button", { name: "Undo import" })
    const earlier = Promise.withResolvers<typeof catalog>()
    mocks.fetch
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValue({ ...catalog, revision: 8, skills: [other] })
    const queryKey = ["agentSkills", "main", "", "user-1"]
    const refresh = client.refetchQueries({ queryKey })
    fireEvent.click(undo)
    await waitFor(() => expect(mocks.errors).toHaveBeenCalledTimes(1))

    // Even if the old request completes late, only the new read may win.
    earlier.resolve(catalog)
    await refresh
    await waitFor(() => expect(client.isFetching({ queryKey })).toBe(0))
    expect(client.getQueryData(queryKey)).toMatchObject({ revision: 8 })
    expect(await screen.findByText("Skill removed")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull()
    expect(
      mocks.fetch.mock.calls.filter((call) => call[2]?.method === "PUT")
    ).toHaveLength(0)
  })

  it("does not write or notify if Firebase changes before undo starts", async () => {
    const client = mount()
    const undo = await screen.findByRole("button", { name: "Undo import" })
    mocks.isCurrentPrincipal.mockReturnValue(false)
    fireEvent.click(undo)
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.errors).not.toHaveBeenCalled()
  })

  it("reports a revision conflict and never retries the write", async () => {
    mocks.fetch
      .mockResolvedValueOnce(catalog)
      .mockRejectedValueOnce(new Error("conflict"))
      .mockResolvedValue({ ...catalog, revision: 8 })
    mount()
    fireEvent.click(await screen.findByRole("button", { name: "Undo import" }))
    await waitFor(() => expect(mocks.errors).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull()
    )
    expect(
      mocks.fetch.mock.calls.filter((call) => call[2]?.method === "PUT")
    ).toHaveLength(1)
    expect(screen.queryByText("Skill removed")).toBeNull()
    expect(screen.queryByText("conflict")).toBeNull()
  })

  it("a workflow gives live controls and limitations, and runs only on request", async () => {
    mocks.run.mockResolvedValue({ id: "run1" })
    const client = mount({
      type: "workflow",
      name: "Weekly report",
      recipeId: "r1",
      limitations: ["No schedule was set."],
    })
    expect(screen.getByText("Workflow saved")).toBeTruthy()
    expect(screen.getByText("No schedule was set.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy()
    expect(mocks.run).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByText("Running")).toBeTruthy()
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({ id: "r1", kgId: "" })
    )
    expect(client.getQueryState(["recipes", "", "user-1"])?.isInvalidated).toBe(
      true
    )
    expect(
      client.getQueryState(["recipes", "", "other-user"])?.isInvalidated
    ).toBe(false)
  })
})
