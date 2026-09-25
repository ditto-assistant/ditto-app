/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { For, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "recipe-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
}))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({ allModels: () => [] }),
}))
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeDocsPanel", () => ({
  CodeModeDocsPanel: (props: {
    catalog: { name: string; label: string }[]
  }) => (
    <div data-testid="tool-catalog">
      <For each={props.catalog}>
        {(tool) => (
          <button type="button" data-testid={`tool-${tool.name}`}>
            {tool.label}
          </button>
        )}
      </For>
    </div>
  ),
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
  priceLabel: () => "",
}))

import { RecipeForm } from "./RecipeForm"

const tools = {
  tools: [
    {
      name: "search",
      label: "Search",
      group: "knowledge",
    },
  ],
  defaultModel: "openai/gpt-5",
}
const refreshedTools = {
  ...tools,
  tools: [{ ...tools.tools[0], label: "Search refreshed" }],
}

const spec = {
  name: "Advanced workflow",
  description: "",
  steps: [
    {
      key: "first",
      name: "First step",
      kind: "script" as const,
      script: 'return "Find the answer"',
    },
  ],
  edges: [],
  inputSchema: [],
}

function renderEditor(client: QueryClient) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="editor-suspended">Loading</p>}>
        <RecipeForm embedded initialSpec={spec} onDone={() => {}} />
      </Suspense>
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  state.pending = undefined
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v2/users/recipe-user/automation-tools")
      return state.pending?.promise ?? Promise.resolve(tools)
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})

afterEach(() => cleanup())

describe("RecipeForm tool-catalog query resets", () => {
  it("keeps the embedded advanced editor and focused description through a delayed reset", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    renderEditor(client)

    const description = await screen.findByPlaceholderText(
      "What this workflow does, in one line"
    )
    fireEvent.click(await screen.findByRole("listitem"))
    const originalTool = await screen.findByTestId("tool-search")
    fireEvent.input(description, { target: { value: "Keep this draft" } })
    description.focus()

    const pending = deferred<unknown>()
    state.pending = pending
    void client.resetQueries({
      queryKey: ["automation-tools", "recipe-user"],
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["automation-tools", "recipe-user"])
      ).toMatchObject({
        status: "pending",
        fetchStatus: "fetching",
      })
    )

    await waitFor(() => {
      expect(screen.queryByTestId("editor-suspended")).toBeNull()
      expect(
        screen.getByPlaceholderText("What this workflow does, in one line")
      ).toBe(description)
      expect(document.activeElement).toBe(description)
      expect(description).toHaveValue("Keep this draft")
      expect(screen.getByTestId("tool-search")).toBe(originalTool)
    })

    pending.resolve(refreshedTools)
    await waitFor(() =>
      expect(
        client.getQueryState(["automation-tools", "recipe-user"])
      ).toMatchObject({
        status: "success",
        fetchStatus: "idle",
      })
    )
    expect(
      screen.getByPlaceholderText("What this workflow does, in one line")
    ).toBe(description)
    expect(document.activeElement).toBe(description)
    expect(description).toHaveValue("Keep this draft")
    expect(screen.getByTestId("tool-search")).toBe(originalTool)
    expect(originalTool).toHaveTextContent("Search refreshed")
  })
})
