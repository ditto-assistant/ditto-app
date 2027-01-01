import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import {
  acknowledgeAgentArtifactSave,
  agentArtifactDetailQueryKey,
  agentArtifactKeys,
  useCreateAgentArtifact,
  useUpdateAgentArtifactContent,
} from "./useAgentArtifacts"

const mocks = vi.hoisted(() => ({
  activeKG: "app_company_owner",
  uid: "user-a",
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.activeKG,
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentArtifacts")>()
  return {
    ...actual,
    updateAgentArtifactContent: mocks.update,
    createAgentArtifact: mocks.create,
  }
})

const artifact = (revision: number): AgentArtifact => ({
  id: "artifact-1",
  userId: "storage-owner",
  agentId: "main",
  path: "ditto/ditto-bench/miners-v7-announcement.md",
  title: "Announcement",
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision,
  editable: true,
  sizeBytes: 2,
  totalLines: 1,
  createdAt: "2026-07-22T00:00:00Z",
  updatedAt: "2026-07-22T00:00:00Z",
})

const read = (kg: string, revision: number, content: string) =>
  ({
    artifact: artifact(revision),
    revision,
    content,
    startLine: 1,
    endLine: 1,
    totalLines: 1,
    totalBytes: content.length,
    truncated: false,
    logicalLineWrapping: false,
    maxDisplayLineBytes: 0,
    hint: kg,
  }) satisfies AgentArtifactReadResult

describe("company artifact save acknowledgement", () => {
  it("keeps Files surface pages in separate query caches", () => {
    const documents = agentArtifactKeys.infiniteList(
      "main",
      "user-a",
      { surface: "documents", compact: true },
      1000,
      "::main"
    )
    const bookmarks = agentArtifactKeys.infiniteList(
      "main",
      "user-a",
      { surface: "bookmarks", compact: true },
      1000,
      "::main"
    )
    expect(documents).not.toEqual(bookmarks)
  })

  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.activeKG = "app_company_owner"
    mocks.uid = "user-a"
    mocks.create.mockReset()
    mocks.update.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  const renderMutation = (options?: { failOffline?: boolean }) => {
    let mutation!: ReturnType<typeof useUpdateAgentArtifactContent>
    const Harness = () => {
      mutation = useUpdateAgentArtifactContent(options)
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => mutation
  }

  it.each([true, false])(
    "without a connection, failOffline %s decides between failing and waiting",
    async (failOffline) => {
      const input = {
        agentId: "main",
        artifactId: "artifact-1",
        baseRevision: 3,
        content: "Typed offline",
        silent: true,
      }
      const save = renderMutation({ failOffline })
      onlineManager.setOnline(false)
      try {
        mocks.update.mockRejectedValueOnce(new TypeError("Failed to fetch"))
        const result = save()
          .mutate(input)
          .then(
            () => "saved",
            () => "failed"
          )
        if (failOffline) {
          expect(await result).toBe("failed")
        } else {
          await waitFor(() =>
            expect(
              queryClient.getMutationCache().getAll()[0]?.state.isPaused
            ).toBe(true)
          )
          expect(mocks.update).not.toHaveBeenCalled()
          mocks.update.mockReset().mockResolvedValue(artifact(4))
        }
        onlineManager.setOnline(true)
        if (failOffline) await queryClient.resumePausedMutations()
        else expect(await result).toBe("saved")
        expect(mocks.update).toHaveBeenCalledTimes(1)
      } finally {
        onlineManager.setOnline(true)
      }
    }
  )

  it("sends the latest acknowledged revision once and advances only the exact KG cache", async () => {
    const companyKey = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      "app_company_owner"
    )
    const personalKey = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      ""
    )
    queryClient.setQueryData(companyKey, read("app_company_owner", 1, "v1"))
    queryClient.setQueryData(personalKey, read("", 1, "personal"))
    mocks.update
      .mockResolvedValueOnce(artifact(2))
      .mockResolvedValueOnce(artifact(3))
    const mutation = renderMutation()

    await mutation().mutate({
      agentId: "main",
      artifactId: "artifact-1",
      content: "v2",
      baseRevision: 1,
      kg: "app_company_owner",
      silent: true,
    })
    await mutation().mutate({
      agentId: "main",
      artifactId: "artifact-1",
      content: "v3",
      baseRevision: 2,
      kg: "app_company_owner",
      silent: true,
    })

    expect(mocks.update).toHaveBeenCalledTimes(2)
    expect(mocks.update.mock.calls.map(([input]) => input)).toMatchObject([
      { kg: "app_company_owner", artifactId: "artifact-1", baseRevision: 1 },
      { kg: "app_company_owner", artifactId: "artifact-1", baseRevision: 2 },
    ])
    expect(queryClient.getQueryData(companyKey)).toMatchObject({
      revision: 3,
      content: "v3",
    })
    expect(queryClient.getQueryData(personalKey)).toMatchObject({
      revision: 1,
      content: "personal",
    })
  })

  it("keeps the dispatch KG immutable when the active workspace switches before acknowledgement", async () => {
    let resolve!: (value: AgentArtifact) => void
    mocks.update.mockReturnValueOnce(
      new Promise<AgentArtifact>((done) => {
        resolve = done
      })
    )
    const companyKey = agentArtifactDetailQueryKey(
      "main",
      "artifact-1",
      "user-a",
      "app_company_owner"
    )
    queryClient.setQueryData(companyKey, read("app_company_owner", 1, "v1"))
    const mutation = renderMutation()

    const pending = mutation().mutate({
      agentId: "main",
      artifactId: "artifact-1",
      content: "v2",
      baseRevision: 1,
      kg: "app_company_owner",
      silent: true,
    })
    mocks.activeKG = "app_other_company"
    resolve(artifact(2))
    await pending

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ kg: "app_company_owner", baseRevision: 1 }),
      { user: expect.objectContaining({ uid: mocks.uid }) }
    )
    expect(queryClient.getQueryData(companyKey)).toMatchObject({
      revision: 2,
      content: "v2",
    })
    expect(
      queryClient.getQueryData(
        agentArtifactDetailQueryKey(
          "main",
          "artifact-1",
          "user-a",
          "app_other_company"
        )
      )
    ).toBeUndefined()
  })
  it("never acknowledges a pending save into a newly signed-in account", async () => {
    let resolve!: (value: AgentArtifact) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    const mutation = renderMutation()
    const pending = mutation().mutate({
      agentId: "main",
      artifactId: "artifact-1",
      content: "A edits",
      baseRevision: 1,
      silent: true,
    })
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce())
    mocks.uid = "user-b"
    resolve(artifact(2))
    await pending
    expect(
      queryClient.getQueryData(
        agentArtifactDetailQueryKey(
          "main",
          "artifact-1",
          "user-b",
          "app_company_owner"
        )
      )
    ).toBeUndefined()
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ kg: "app_company_owner" }),
      { user: expect.objectContaining({ uid: "user-a" }) }
    )
  })

  it.each([false, true])(
    "captures create principal and source graph before completion; accountChanged=%s",
    async (accountChanged) => {
      let resolve!: (value: AgentArtifact) => void
      mocks.create.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done
        })
      )
      let mutation!: ReturnType<typeof useCreateAgentArtifact>
      const Harness = () => {
        mutation = useCreateAgentArtifact()
        return null
      }
      render(() => (
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>
      ))
      const pending = mutation.mutate({
        agentId: "main",
        path: "answer.md",
        content: "Answer",
        suppressErrorToast: true,
      })
      await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce())
      mocks.activeKG = "another-graph"
      if (accountChanged) mocks.uid = "user-b"
      resolve({ ...artifact(1), content: "Answer" })
      await pending
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ kg: "app_company_owner" }),
        { user: expect.objectContaining({ uid: "user-a" }) }
      )
      expect(
        queryClient.getQueryData(
          agentArtifactDetailQueryKey(
            "main",
            "artifact-1",
            mocks.uid,
            "another-graph"
          )
        )
      ).toBeUndefined()
      const origin = queryClient.getQueryData(
        agentArtifactDetailQueryKey(
          "main",
          "artifact-1",
          "user-a",
          "app_company_owner"
        )
      )
      if (accountChanged) expect(origin).toBeUndefined()
      else expect(origin).toMatchObject({ content: "Answer", revision: 1 })
    }
  )

  it("reports a failed create at once without a connection when asked to", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.create.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    let mutation!: ReturnType<typeof useCreateAgentArtifact>
    const Harness = () => {
      mutation = useCreateAgentArtifact({ failOffline: true })
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    onlineManager.setOnline(false)
    try {
      await expect(
        mutation.mutate({ agentId: "main", suppressErrorToast: true })
      ).rejects.toThrow("Failed to fetch")
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it("updates matching list caches without copying content into another actor or graph", async () => {
    const keys = [
      ["agent-artifacts", "recent", "user-a", "app_company_owner", 20, ""],
      ["agent-artifacts", "main", "user-a", "", 20, "app_company_owner"],
      agentArtifactKeys.infiniteList(
        "main",
        "user-a",
        {},
        20,
        "::app_company_owner"
      ),
      agentArtifactKeys.infiniteList(
        "__all_agent_artifacts__",
        "user-a",
        {},
        20,
        "main|agent::app_company_owner"
      ),
      ["agent-artifacts", "recent", "user-b", "app_company_owner", 20, ""],
      ["agent-artifacts", "recent", "user-a", "other-graph", 20, ""],
      agentArtifactKeys.infiniteList(
        "main",
        "user-b",
        {},
        20,
        "::app_company_owner"
      ),
      agentArtifactKeys.infiniteList("main", "user-a", {}, 20, "::other-graph"),
    ]
    keys.forEach((key) =>
      queryClient.setQueryData(key, {
        items: [{ ...artifact(1), content: "Before" }],
        total: 1,
        page: 1,
        pageSize: 20,
      })
    )
    mocks.update.mockResolvedValueOnce({ ...artifact(2), content: "After" })
    const mutation = renderMutation()
    await mutation().mutate({
      agentId: "main",
      artifactId: "artifact-1",
      content: "After",
      baseRevision: 1,
      silent: true,
    })
    keys.forEach((key, index) =>
      expect(queryClient.getQueryData(key)).toMatchObject({
        items: [
          {
            content: index < 4 ? "After" : "Before",
            revision: index < 4 ? 2 : 1,
          },
        ],
      })
    )
  })
})

describe("artifact lists after one file is read", () => {
  const listKey = agentArtifactKeys.infiniteList(
    "main",
    "user-a",
    { surface: "bookmarks", compact: true },
    1000,
    "::app_company_owner"
  )
  const loadedAt = Date.now() - 5_000
  const seed = (items: AgentArtifact[]) => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(
      listKey,
      {
        pages: [{ items, page: 1, pageSize: 1000, total: items.length }],
        pageParams: [1],
      },
      { updatedAt: loadedAt }
    )
    return queryClient
  }
  const refresh = (queryClient: QueryClient) =>
    acknowledgeAgentArtifactSave(
      queryClient,
      { ...artifact(2), title: "Renamed" },
      "user-a",
      "app_company_owner"
    )

  it("still counts a list as outdated when it lacks a new file", () => {
    const queryClient = seed([{ ...artifact(1), id: "another-file" }])
    void queryClient.invalidateQueries({ queryKey: listKey })
    refresh(queryClient)
    const state = queryClient.getQueryState(listKey)
    expect(state?.isInvalidated).toBe(true)
    expect(state?.dataUpdatedAt).toBe(loadedAt)
  })

  it("updates the file's row without calling the list just loaded", () => {
    const queryClient = seed([artifact(1)])
    void queryClient.invalidateQueries({ queryKey: listKey })
    refresh(queryClient)
    const state = queryClient.getQueryState<{
      pages: { items: AgentArtifact[] }[]
    }>(listKey)
    expect(state?.data?.pages[0].items[0].title).toBe("Renamed")
    expect(state?.isInvalidated).toBe(true)
    expect(state?.dataUpdatedAt).toBe(loadedAt)
  })
})
