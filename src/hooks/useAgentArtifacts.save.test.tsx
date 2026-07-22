import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import {
  agentArtifactDetailQueryKey,
  useUpdateAgentArtifactContent,
} from "./useAgentArtifacts"

const mocks = vi.hoisted(() => ({
  activeKG: "app_company_owner",
  update: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.activeKG,
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentArtifacts")>()
  return { ...actual, updateAgentArtifactContent: mocks.update }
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
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.activeKG = "app_company_owner"
    mocks.update.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  const renderMutation = () => {
    let mutation!: ReturnType<typeof useUpdateAgentArtifactContent>
    const Harness = () => {
      mutation = useUpdateAgentArtifactContent()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return () => mutation
  }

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

    await mutation().mutateAsync({
      agentId: "main",
      artifactId: "artifact-1",
      content: "v2",
      baseRevision: 1,
      kg: "app_company_owner",
      silent: true,
    })
    await mutation().mutateAsync({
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

    const pending = mutation().mutateAsync({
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
      expect.objectContaining({ kg: "app_company_owner", baseRevision: 1 })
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
})
