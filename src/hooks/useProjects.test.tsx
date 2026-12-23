import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush, Loading, Show } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { ProjectList } from "@/api/projects"
import { projectsQueryKey, useProjects } from "./useProjects"

const mock = vi.hoisted(() => ({
  graph: (): string | undefined => "",
  uid: (): string => "alice",
  list: vi.fn(),
}))
vi.mock("@/api/projects", () => ({ listProjects: mock.list }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mock.uid() }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mock.graph,
}))

const data = (name: string): ProjectList => ({
  kgId: "",
  projects: [
    {
      id: "p",
      kgId: "",
      name,
      description: "",
      repos: [],
      resources: [],
      agents: [],
      taskCount: 0,
    },
  ],
})
afterEach(() => {
  cleanup()
  mock.list.mockReset()
})

it("returns to Code with stale same-space projects while refetch is still pending", async () => {
  const client = new QueryClient()
  const [open, setOpen] = createSignal(false)
  const [graph, setGraph] = createSignal<string | undefined>("")
  const [uid, setUid] = createSignal("alice")
  mock.graph = graph
  mock.uid = uid
  let finish!: (result: ProjectList) => void
  mock.list
    .mockReturnValueOnce(
      new Promise<ProjectList>((resolve) => {
        finish = resolve
      })
    )
    .mockImplementation(() => new Promise(() => {}))
  client.setQueryData(projectsQueryKey("", "alice"), data("Saved"), {
    updatedAt: 1,
  })
  function Code() {
    const state = useProjects()
    return <p>Inbox {state.projects()[0]?.name ?? "empty"}</p>
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>Waiting</p>}>
        <Show when={open()} fallback={<p>Chat</p>}>
          <Code />
        </Show>
      </Loading>
    </QueryClientProvider>
  ))
  setOpen(true)
  flush()
  await waitFor(() => expect(mock.list).toHaveBeenCalledOnce())
  expect(await screen.findByText("Inbox Saved")).toBeVisible()
  finish(data("Updated"))
  expect(await screen.findByText("Inbox Updated")).toBeVisible()
  setGraph("team")
  flush()
  expect(await screen.findByText("Inbox empty")).toBeVisible()
  client.setQueryData(projectsQueryKey("team", "alice"), data("Team"))
  expect(await screen.findByText("Inbox Team")).toBeVisible()
  setUid("bob")
  flush()
  expect(await screen.findByText("Inbox empty")).toBeVisible()
  setUid("alice")
  setGraph(undefined)
  flush()
  expect(await screen.findByText("Inbox empty")).toBeVisible()
})
