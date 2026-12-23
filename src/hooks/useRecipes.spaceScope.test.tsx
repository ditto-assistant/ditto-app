import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { RecipeWriteSpec } from "@/api/recipes"

const mocks = vi.hoisted(() => ({
  getRecipeByKey: vi.fn(),
  listRecipes: vi.fn(),
  listPendingRecipeActions: vi.fn(),
  createRecipe: vi.fn(),
  setRecipeArchived: vi.fn(),
  graph: { ready: true, kgID: "", alias: "main" },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "recipe-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph,
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  getRecipeByKey: mocks.getRecipeByKey,
  listRecipes: mocks.listRecipes,
  listPendingRecipeActions: mocks.listPendingRecipeActions,
  createRecipe: mocks.createRecipe,
  setRecipeArchived: mocks.setRecipeArchived,
}))

import {
  useCreateRecipe,
  usePendingRecipeActions,
  useRecipeByKey,
  useRecipesList,
  useSetRecipeArchived,
} from "./useRecipes"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.graph = { ready: true, kgID: "", alias: "main" }
})

function wrap(client: QueryClient) {
  return (props: { children: unknown }) => (
    <QueryClientProvider client={client}>
      {props.children as never}
    </QueryClientProvider>
  )
}

describe("recipe hooks space scoping", () => {
  it("scopes listRecipes and pending actions to the active space", async () => {
    mocks.graph = {
      ready: true,
      kgID: "app_work_recipe-user",
      alias: "work-7e683d",
    }
    mocks.listRecipes.mockResolvedValue({ ok: { recipes: [] } })
    mocks.listPendingRecipeActions.mockResolvedValue({ ok: { actions: [] } })

    const client = new QueryClient()
    renderHook(
      () => {
        useRecipesList()
        usePendingRecipeActions()
      },
      { wrapper: wrap(client) }
    )

    await vi.waitFor(() => {
      expect(mocks.listRecipes).toHaveBeenCalledWith(
        "recipe-user",
        "app_work_recipe-user"
      )
      expect(mocks.listPendingRecipeActions).toHaveBeenCalledWith(
        "recipe-user",
        "app_work_recipe-user"
      )
    })
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey)
    ).toEqual(
      expect.arrayContaining([
        ["recipes", "app_work_recipe-user", "recipe-user"],
        ["recipe-pending-actions", "app_work_recipe-user", "recipe-user"],
      ])
    )
  })

  it("holds recipe and pending action queries while a non-main space alias is unresolved", async () => {
    mocks.graph = { ready: false, kgID: "", alias: "work-7e683d" }
    mocks.listRecipes.mockResolvedValue({ ok: { recipes: [] } })
    mocks.listPendingRecipeActions.mockResolvedValue({ ok: { actions: [] } })

    const client = new QueryClient()
    const { result } = renderHook(
      () => ({
        list: useRecipesList(),
        actions: usePendingRecipeActions(),
      }),
      { wrapper: wrap(client) }
    )

    flush()
    await Promise.resolve()
    expect(result.list.fetchStatus).toBe("idle")
    expect(result.actions.query.fetchStatus).toBe("idle")
    expect(mocks.listRecipes).not.toHaveBeenCalled()
    expect(mocks.listPendingRecipeActions).not.toHaveBeenCalled()
  })

  it("scopes useCreateRecipe to the active space and refuses writes while unresolved", async () => {
    const spec: RecipeWriteSpec = {
      name: "Work Brief",
      steps: [{ name: "Step 1", kind: "agentic", goal: "Check Jira" }],
    }
    mocks.createRecipe.mockResolvedValue({
      ok: {
        id: "r-1",
        userId: "recipe-user",
        kgId: "app_work_recipe-user",
        name: "Work Brief",
        description: "",
        enabled: true,
        status: "active",
        createdAt: "2026-11-26T00:00:00Z",
        updatedAt: "2026-11-26T00:00:00Z",
        steps: [],
        edges: [],
        inputSchema: [],
        pendingActionsCount: 0,
        issues: [],
      },
    })

    mocks.graph = { ready: false, kgID: "", alias: "work-7e683d" }
    const client = new QueryClient()
    const { result } = renderHook(
      () => useCreateRecipe({ quietError: true, quietSuccess: true }),
      {
        wrapper: wrap(client),
      }
    )

    await expect(result.mutate(spec)).rejects.toThrow(/still loading/i)
    expect(mocks.createRecipe).not.toHaveBeenCalled()

    mocks.graph = {
      ready: true,
      kgID: "app_work_recipe-user",
      alias: "work-7e683d",
    }

    await result.mutate(spec)
    expect(mocks.createRecipe).toHaveBeenCalledWith("recipe-user", spec, {
      kgId: "app_work_recipe-user",
    })
  })

  it("uses a distinct cache key when includeArchived is enabled", async () => {
    mocks.listRecipes.mockResolvedValue({ ok: { recipes: [] } })

    const client = new QueryClient()
    renderHook(
      () => {
        useRecipesList()
        useRecipesList({ includeArchived: () => true })
      },
      { wrapper: wrap(client) }
    )

    await vi.waitFor(() => {
      expect(mocks.listRecipes).toHaveBeenCalledWith("recipe-user", "")
      expect(mocks.listRecipes).toHaveBeenCalledWith("recipe-user", "", {
        includeArchived: true,
      })
    })
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey)
    ).toEqual(
      expect.arrayContaining([
        ["recipes", "", "recipe-user"],
        ["recipes", "", "recipe-user", "archived"],
      ])
    )
  })

  it("resolves a promise from useSetRecipeArchived().mutate and updates the recipe cache", async () => {
    const archivedRecipe = {
      id: "r-arch",
      userId: "recipe-user",
      kgId: "",
      name: "Weekly digest",
      description: "",
      enabled: false,
      status: "active" as const,
      archivedAt: "2026-12-14T12:00:00Z",
      createdAt: "2026-12-10T00:00:00Z",
      updatedAt: "2026-12-14T12:00:00Z",
      steps: [],
      edges: [],
      inputSchema: [],
      pendingActionsCount: 0,
      issues: [],
    }
    mocks.setRecipeArchived.mockResolvedValue({ ok: archivedRecipe })

    const client = new QueryClient()
    const { result } = renderHook(() => useSetRecipeArchived(), {
      wrapper: wrap(client),
    })

    const resolved = await result.mutate({ id: "r-arch", archived: true })
    expect(mocks.setRecipeArchived).toHaveBeenCalledWith(
      "recipe-user",
      "r-arch",
      true
    )
    expect(resolved.archivedAt).toBe("2026-12-14T12:00:00Z")
    expect(client.getQueryData(["recipe", "r-arch", "recipe-user"])).toEqual(
      archivedRecipe
    )
  })
})

it("rechecks a persisted miss when a starter is opened again", async () => {
  const client = new QueryClient()
  const key = "personal-starter:weekly-meal-plan"
  client.setQueryData(["recipe-by-key", key, "recipe-user"], null)
  mocks.getRecipeByKey.mockResolvedValue({ id: "saved" })
  const { result } = renderHook(
    () =>
      useRecipeByKey(
        () => key,
        () => true,
        { refreshOnOpen: true }
      ),
    { wrapper: wrap(client) }
  )
  await vi.waitFor(() => expect(result.data?.id).toBe("saved"))
})
