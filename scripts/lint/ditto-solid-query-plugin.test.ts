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

it("keeps the old pending-guard rule name as a compatibility alias", () => {
  expect(plugin.rules["require-pending-guarded-query-data"]).toBe(
    plugin.rules["require-guarded-query-data"]
  )
})
