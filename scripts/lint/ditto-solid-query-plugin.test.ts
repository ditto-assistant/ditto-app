// @ts-expect-error -- oxlint does not export RuleTester through package exports.
import { RuleTester } from "../../node_modules/oxlint/dist/plugins-dev.js"
import { describe, expect, it } from "vitest"
// @ts-expect-error -- local oxlint JS plugin has no TypeScript declarations.
import plugin from "./ditto-solid-query-plugin.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
})

tester.run(
  "no-query-result-destructure",
  plugin.rules["no-query-result-destructure"],
  {
    valid: [
      "const query = useQuery(() => ({ queryKey: ['x'], queryFn }))",
      "const query = useDittoQuery({ queryKey: 'x', url: '/x', schema })",
      "const { user, isLoading } = useAuth()",
    ],
    invalid: [
      {
        code: "const { data, isLoading } = useQuery(() => ({ queryKey: ['x'], queryFn }))",
        errors: [{ messageId: "noDestructure" }],
      },
      {
        code: "const { data } = useDittoQuery({ queryKey: 'x', url: '/x', schema })",
        errors: [{ messageId: "noDestructure" }],
      },
    ],
  }
)

tester.run(
  "require-guarded-query-data",
  plugin.rules["require-guarded-query-data"],
  {
    valid: [
      "const items = createMemo(() => query.isPending ? [] : (query.data?.items ?? []))",
      "const items = createMemo(() => query.isSuccess ? (query.data?.items ?? []) : [])",
      "const items = () => query.status === 'success' ? (query.data?.items ?? []) : []",
      "const view = () => (<Show when={query.isSuccess}><List items={query.data} /></Show>)",
      "const Todos = () => (<ErrorBoundary fallback={<ErrorPanel />}><Suspense fallback={<TodosSkeleton />}><List items={query.data} /></Suspense></ErrorBoundary>)",
      "const count = () => workflowCount()",
      "createEffect(() => { if (query.data) doThing(query.data) })",
      "const handleSave = () => query.isLoading ? undefined : query.data",
    ],
    invalid: [
      {
        code: "const items = createMemo(() => query.isLoading ? [] : (query.data?.items ?? []))",
        errors: [{ messageId: "missingGuard" }],
      },
      {
        code: "const items = () => query.data?.items ?? []",
        errors: [{ messageId: "missingGuard" }],
      },
      {
        code: "const connected = () => !status.isLoading && !!status.data?.connected",
        errors: [{ messageId: "missingGuard" }],
      },
      {
        code: "const view = () => (<Show when={!query.isLoading}><List items={query.data} /></Show>)",
        errors: [{ messageId: "missingGuard" }],
      },
    ],
  }
)

tester.run(
  "require-guarded-jsx-query-data",
  plugin.rules["require-guarded-jsx-query-data"],
  {
    valid: [
      // Properly guarded JSX read: isSuccess in the same component.
      `function RecipesSurface() {
        const query = useDittoQuery({ queryKey: "recipes", url: "/recipes", schema })
        return (
          <Show when={query.isSuccess && (query.data?.recipes ?? []).length > 0} fallback={<Empty />}>
            <List items={query.data?.recipes ?? []} />
          </Show>
        )
      }`,
      // isPending guard counts, even when isLoading also appears nearby.
      `function RecipesSurface() {
        const query = useDittoQuery({ queryKey: "recipes", url: "/recipes", schema })
        return (
          <Show when={!query.isPending} fallback={<Spinner spinning={query.isLoading} />}>
            <List items={query.data?.recipes ?? []} />
          </Show>
        )
      }`,
      // status === "success" guard counts.
      `function RecipesSurface() {
        const query = useDittoQuery({ queryKey: "recipes", url: "/recipes", schema })
        return (
          <Show when={query.status === "success"}>
            <List items={query.data?.recipes ?? []} />
          </Show>
        )
      }`,
      // Event-handler reads never suspend.
      `function SaveButton() {
        const query = useDittoQuery({ queryKey: "recipe", url: "/recipe", schema })
        return <button onClick={() => save(query.data)}>Save</button>
      }`,
      // Ref callbacks never suspend.
      `function Chart() {
        const query = useDittoQuery({ queryKey: "chart", url: "/chart", schema })
        return <div ref={(el) => renderChart(el, query.data)} />
      }`,
      // Intentional inner <Suspense> isolates the read.
      `function Todos() {
        const query = useDittoQuery({ queryKey: "todos", url: "/todos", schema })
        return (
          <ErrorBoundary fallback={<ErrorPanel />}>
            <Suspense fallback={<TodosSkeleton />}>
              <List items={query.data} />
            </Suspense>
          </ErrorBoundary>
        )
      }`,
      // placeholderData means .data is defined from first render.
      `function Badge() {
        const query = useDittoQuery({ queryKey: "count", url: "/count", schema, placeholderData: { count: 0 } })
        return <span>{query.data?.count}</span>
      }`,
      // Not a query object: plain props.data read stays out of scope.
      `function Panel(props) {
        return <div>{props.data}</div>
      }`,
    ],
    invalid: [
      // Fixture 1 (RecipeDetail pre-fix): .data read in the outermost <Show when>.
      {
        code: `function RecipeDetail() {
          const runs = useDittoQuery({ queryKey: "runs", url: "/runs", schema })
          return (
            <Show when={(runs.data?.runs ?? []).length > 0} fallback={<EmptyRuns />}>
              <RunsList runs={runs.data?.runs ?? []} />
            </Show>
          )
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
      // Fixture 2 (RecipesSurface pre-fix): isLoading used as data-availability guard.
      {
        code: `function RecipesSurface() {
          const query = useDittoQuery({ queryKey: "recipes", url: "/recipes", schema })
          return (
            <Show when={!query.isError}>
              <Show when={!query.isLoading}>
                <Show when={(query.data?.recipes ?? []).length > 0} fallback={<Empty />}>
                  <List items={query.data?.recipes ?? []} />
                </Show>
              </Show>
            </Show>
          )
        }`,
        errors: [{ messageId: "isLoadingIsNotAGuard" }],
      },
      // Unguarded read in JSX children.
      {
        code: `function Title() {
          const detailQuery = useQuery(() => ({ queryKey: ["detail"], queryFn }))
          return <h1>{detailQuery.data?.title}</h1>
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
      // Non-handler function-valued attribute still runs in render tracking.
      {
        code: `function Rows() {
          const query = useDittoQuery({ queryKey: "rows", url: "/rows", schema })
          return <For each={query.data?.rows ?? []}>{(row) => <Row row={row} />}</For>
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
    ],
  }
)

tester.run(
  "no-static-accessor-query-key",
  plugin.rules["no-static-accessor-query-key"],
  {
    valid: [
      // Function-form key and url track the accessor.
      `function useGraphShares(appId) {
        return useDittoQuery({
          queryKey: () => ["graphShares", appId()],
          url: (userId) => \`/api/v5/apps/\${appId()}/shares\`,
          schema: SharesSchema,
        })
      }`,
      // Static key without accessor calls is fine.
      `function useUser() {
        return useDittoQuery({ queryKey: ["user"], url: "/api/v2/user", schema: UserSchema })
      }`,
      // Plain (non-call) interpolation in url is out of scope.
      `function useTools(id) {
        return useDittoQuery({ queryKey: ["tools", id], url: \`/api/v2/servers/\${id}/tools\`, schema })
      }`,
      // Calls over static values (no accessor invocation) are not captures.
      `function useUserKeyStorage(provider) {
        return useDittoQuery({
          queryKey: provider ? ["keyStorage", provider] : "keyStorage",
          url: \`/api/v5/key-storage\${provider ? \`?provider=\${encodeURIComponent(provider)}\` : ""}\`,
          schema,
        })
      }`,
      // Thunk options re-run reactively; calls inside are safe.
      `function useThreads(kgID) {
        return useQuery(() => ({ queryKey: ["threads", kgID()], queryFn }))
      }`,
      // Module-top-level constants are exempt.
      `const staticQuery = useQuery({ queryKey: ["boot", now()], queryFn })`,
    ],
    invalid: [
      // Fixture 3 (useGraphShares pre-fix): accessor baked into key and url.
      {
        code: `function useGraphShares(appId) {
          return useDittoQuery({
            queryKey: ["graphShares", appId()],
            url: \`/api/v5/apps/\${appId()}/shares\`,
            schema: SharesSchema,
          })
        }`,
        errors: [{ messageId: "staticQueryKey" }, { messageId: "staticUrl" }],
      },
      // Optional-chained accessor calls count too.
      {
        code: `function useStreamStatus() {
          const { user } = useAuthContext()
          return useQuery({ queryKey: ["stream-status", user()?.uid], queryFn })
        }`,
        errors: [{ messageId: "staticQueryKey" }],
      },
    ],
  }
)

it("keeps the old pending-guard rule name as a compatibility alias", () => {
  expect(plugin.rules["require-pending-guarded-query-data"]).toBe(
    plugin.rules["require-guarded-query-data"]
  )
})
