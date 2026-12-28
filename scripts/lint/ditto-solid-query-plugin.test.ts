import { RuleTester } from "../../node_modules/oxlint/dist/plugins-dev.js"
import { describe, expect, it } from "vitest"
import plugin from "./ditto-solid-query-plugin.mjs"

RuleTester.describe = describe
RuleTester.it = it

/**
 * The plugin is untyped JS, so `meta.type` infers as `string` rather than
 * oxlint's literal union. Narrow each rule to the type `RuleTester.run` expects.
 */
type Rule = Parameters<RuleTester["run"]>[1]
const rule = (name: keyof typeof plugin.rules): Rule =>
  plugin.rules[name] as Rule

const tester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
})

tester.run("no-query-result-destructure", rule("no-query-result-destructure"), {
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
})

tester.run("require-guarded-query-data", rule("require-guarded-query-data"), {
  valid: [
    "const items = createMemo(() => query.isPending ? [] : (query.data?.items ?? []))",
    "const items = createMemo(() => query.isSuccess ? (query.data?.items ?? []) : [])",
    "const items = () => query.status === 'success' ? (query.data?.items ?? []) : []",
    "const alias = query; const items = createMemo(() => alias.isPending ? [] : (query.data?.items ?? []))",
    `const items = createMemo(() => {
        const one = 1; const two = 2; const three = 3; const four = 4
        const five = 5; const six = 6; const seven = 7; const eight = 8
        const nine = 9; const ten = 10; const eleven = 11; const twelve = 12
        if (query.isPending) return []
        return query.data?.items ?? []
      })`,
    `const query = useQuery(() => options)
       const items = createMemo(() => {
         const pending = query.isPending
         if (otherCondition) { const pending = false; useValue(pending) }
         return pending ? [] : (query.data?.items ?? [])
       })`,
    "const view = () => (<Show when={query.isSuccess}><List items={query.data} /></Show>)",
    "const Todos = () => (<Errored fallback={<ErrorPanel />}><Loading fallback={<TodosSkeleton />}><List items={query.data} /></Loading></Errored>)",
    "const count = () => workflowCount()",
    "const items = createMemo(() => queryData(query)?.items ?? [])",
    "createEffect(() => query.isPending ? [] : query.data, (rows) => persist(rows))",
    "createRenderEffect(() => queryData(query), (data) => paint(data))",
    "createEffect(() => queryData(query), (data) => { if (data) doThing(data) })",
    "const handleSave = () => query.isLoading ? undefined : query.data",
  ],
  invalid: [
    {
      code: "createEffect(() => query.data?.items ?? [], (items) => persist(items))",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "createRenderEffect(() => query.data, (data) => paint(data))",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const items = createMemo(() => query.isLoading ? [] : (query.data?.items ?? []))",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const items = () => query.data?.items ?? []",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const alias = query; const items = createMemo(() => alias.data?.items ?? [])",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const otherQuery = useQuery(() => other); const items = createMemo(() => otherQuery.isPending ? [] : (query.data?.items ?? []))",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const items = createMemo(() => query.isPending ? (query.data?.stale ?? []) : [])",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const items = createMemo(() => { let pending = query.isPending; pending = false; return pending ? [] : query.data })",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const items = createMemo(() => { if (otherCondition) { const pending = query.isPending } return pending ? [] : query.data })",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "function one() { const query = useQuery(() => oneOptions); const alias = query; return createMemo(() => alias.isPending ? [] : alias.data) } function two() { const alias = plainValue; const query = useQuery(() => twoOptions); return createMemo(() => alias.isPending ? [] : query.data) }",
      errors: [{ messageId: "missingGuard" }],
    },
    {
      code: "const query = useQuery(() => options); const loadCount = () => query.data?.count ?? 0",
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
})

tester.run("no-unstable-keyed-show", rule("no-unstable-keyed-show"), {
  valid: [
    "const view = <Show keyed when={selectedId()}>{(id) => <Editor id={id} />}</Show>",
    "const view = <Show when={query.data}>{() => <Panel />}</Show>",
    "const view = <Show keyed when={query.data?.id}>{(id) => <Panel id={id} />}</Show>",
    "const view = <Show keyed when={plain.data}>{(value) => <Panel value={value} />}</Show>",
    "const view = <Show keyed={false} when={selectedId()}>{() => <Editor />}</Show>",
  ],
  invalid: [
    {
      code: "const view = <Show keyed when={selectedId()}>{() => <Editor />}</Show>",
      errors: [{ messageId: "zeroArityChild" }],
    },
    {
      code: "const query = useQuery(() => options); const view = <Show keyed when={query.data}>{(data) => <Panel data={data} />}</Show>",
      errors: [{ messageId: "queryDataIdentity" }],
    },
  ],
})

tester.run(
  "require-guarded-jsx-query-data",
  rule("require-guarded-jsx-query-data"),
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
      // Intentional inner <Loading> isolates the read.
      `function Todos() {
        const query = useDittoQuery({ queryKey: "todos", url: "/todos", schema })
        return (
          <Errored fallback={<ErrorPanel />}>
            <Loading fallback={<TodosSkeleton />}>
              <List items={query.data} />
            </Loading>
          </Errored>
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
      // Blessed error-state shape: isError means the query is settled, so the
      // nothing-to-show gate `isError && !q.data` cannot suspend (short-
      // circuit skips the read entirely while pending).
      `function Grants() {
        const query = useDittoQuery({ queryKey: "grants", url: "/grants", schema })
        return (
          <Switch>
            <Match when={query.isError && !query.data}><ErrorState /></Match>
            <Match when={query.isPending}><Skeleton /></Match>
            <Match when={true}><List items={query.data?.rows ?? []} /></Match>
          </Switch>
        )
      }`,
      // Dominating ternary in JSX: read sits in the alternate of isPending.
      `function Roster() {
        const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
        return <div>{query.isPending ? <Skeleton /> : <List items={query.data?.rows ?? []} />}</div>
      }`,
      // Dominating logical guard: read in the right operand of isSuccess &&.
      `function Title() {
        const query = useDittoQuery({ queryKey: "title", url: "/title", schema })
        return <div>{query.isSuccess && <h1>{query.data?.title}</h1>}</div>
      }`,
      // Switch ordering: an earlier <Match when={query.isPending}> captures
      // the pending state before the content Match reads .data.
      `function Surface() {
        const query = useDittoQuery({ queryKey: "rows", url: "/rows", schema })
        return (
          <Switch fallback={<Empty />}>
            <Match when={query.isError}><ErrorPanel /></Match>
            <Match when={query.isPending}><Skeleton /></Match>
            <Match when={true}><List items={query.data?.rows ?? []} /></Match>
          </Switch>
        )
      }`,
      // Component-body read guarded by a dominating isPending ternary.
      `function Roster() {
        const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
        const rows = query.isPending ? [] : (query.data?.rows ?? [])
        return <List items={rows} />
      }`,
      // Component-body read dominated by an isPending early return.
      `function Roster() {
        const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
        if (query.isPending) return <Skeleton />
        const rows = query.data?.rows ?? []
        return <List items={rows} />
      }`,
      // Event-handler reads in the component body never run during render.
      `function SaveBar() {
        const query = useDittoQuery({ queryKey: "doc", url: "/doc", schema })
        const handleSave = () => save(query.data)
        return <button onClick={handleSave}>Save</button>
      }`,
      // createEffect / onSettled callbacks never suspend.
      `function Sync() {
        const query = useDittoQuery({ queryKey: "doc", url: "/doc", schema })
        createEffect(() => queryData(query), (data) => { if (data) persist(data) })
        onSettled(() => { hydrate(query.data) })
        return <div />
      }`,
      // Async functions never suspend render tracking.
      `function Exporter() {
        const query = useDittoQuery({ queryKey: "doc", url: "/doc", schema })
        async function exportDoc() { await upload(query.data) }
        return <button onClick={exportDoc}>Export</button>
      }`,
      // try/catch-wrapped body reads are handled non-render code.
      `function Meta() {
        const query = useDittoQuery({ queryKey: "meta", url: "/meta", schema })
        let parsed = null
        try { parsed = JSON.parse(query.data?.raw ?? "{}") } catch {}
        return <div>{parsed}</div>
      }`,
      // Lowercase non-JSX helper is not a component; body reads there are the
      // derived-accessor rule's territory, not this rule's.
      `function useRows() {
        const query = useQuery(() => ({ queryKey: ["rows"], queryFn }))
        const rows = query.data?.rows ?? []
        return rows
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
      // Reviewer-verified bypass: a textual isPending occurrence elsewhere in
      // the component does not dominate the JSX read.
      {
        code: `function Roster() {
          const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
          const label = query.isPending ? "Loading" : "Ready"
          return <section aria-label={label}><List items={query.data?.rows} /></section>
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
      // Guard in the WRONG branch: consequent of isPending reads .data while
      // the query is pending.
      {
        code: `function Roster() {
          const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
          return <div>{query.isPending ? <List items={query.data?.rows} /> : <Done />}</div>
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
      // Guard on a DIFFERENT query identifier does not protect this read.
      {
        code: `function Pair() {
          const alpha = useQuery(() => ({ queryKey: ["alpha"], queryFn }))
          const beta = useQuery(() => ({ queryKey: ["beta"], queryFn }))
          return <Show when={alpha.isSuccess}><div>{beta.data?.title}</div></Show>
        }`,
        errors: [{ messageId: "missingJsxGuard" }],
      },
      // Reviewer-verified bypass: unguarded component-body initializer read.
      {
        code: `function Roster() {
          const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
          const rows = query.data?.rows ?? []
          return <ul>{rows.map((row) => <li>{row}</li>)}</ul>
        }`,
        errors: [{ messageId: "missingBodyGuard" }],
      },
      // isLoading is not a data-availability guard for body reads either.
      {
        code: `function Roster() {
          const query = useDittoQuery({ queryKey: "roster", url: "/roster", schema })
          const rows = query.isLoading ? [] : (query.data?.rows ?? [])
          return <List items={rows} />
        }`,
        errors: [{ messageId: "isLoadingIsNotAGuard" }],
      },
    ],
  }
)

tester.run(
  "no-static-accessor-query-key",
  rule("no-static-accessor-query-key"),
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
      // Template-string key without accessor calls is fine.
      `function useGraph(kgID) {
        return useDittoQuery({ queryKey: \`graph-\${kgID}\`, url: \`/api/v5/graphs/\${kgID}\`, schema })
      }`,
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
      // Conditional-expression keys bake the accessor call too.
      {
        code: `function useThing(id) {
          return useDittoQuery({
            queryKey: id() ? ["thing", id()] : ["things"],
            url: "/api/v5/things",
            schema,
          })
        }`,
        errors: [{ messageId: "staticQueryKey" }],
      },
      // Template-string keys with accessor calls bake the value at creation.
      {
        code: `function useGraph(kgID) {
          return useDittoQuery({
            queryKey: \`graph-\${kgID()}\`,
            url: (userId) => \`/api/v5/graphs/\${kgID()}\`,
            schema,
          })
        }`,
        errors: [{ messageId: "staticQueryKey" }],
      },
      // Conditional url with an accessor call is baked at creation too.
      {
        code: `function useMode(flag) {
          return useDittoQuery({ queryKey: ["mode"], url: flag() ? "/api/a" : "/api/b", schema })
        }`,
        errors: [{ messageId: "staticUrl" }],
      },
    ],
  }
)

tester.run(
  "no-unsnapshotted-query-signal",
  rule("no-unsnapshotted-query-signal"),
  {
    valid: [
      `function Panel() {
        const userQuery = useUser()
        const [retained, setRetained] = createSignal(snapshot(queryData(userQuery)))
        return <button onClick={() => setRetained(snapshot(queryData(userQuery)))}>{retained()?.name}</button>
      }`,
      `function Panel() {
        const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
        const [retained, setRetained] = createSignal()
        createEffect(() => deepData(queryData(query)), (next) => { if (next) setRetained(next) })
        return <div />
      }`,
      `function Panel() {
        const plain = { data: "hello" }
        const [value, setValue] = createSignal(plain.data)
        return <button onClick={() => setValue(plain.data)}>{value()}</button>
      }`,
      `function Panel() {
        const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
        const [count, setCount] = createSignal(0)
        return <button onClick={() => setCount(query.data.length)}>{count()}</button>
      }`,
      `function Panel() {
        const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
        const [retained, setRetained] = createSignal()
        return <button onClick={() => setRetained(deep(queryData(query)))} />
      }`,
      `function Panel() {
        const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
        const [retained, setRetained] = createSignal()
        return <button onClick={() => setRetained(snapshot([queryData(query)]))} />
      }`,
    ],
    invalid: [
      {
        code: `function BillingTab() {
          const userQuery = useUser()
          const [retained, setRetained] = createSignal(userQuery.isPending ? undefined : queryData(userQuery))
          return <div />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(queryData(query))} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(() => query.data)} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(() => { return queryData(query) })} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(structuredClone(queryData(query)))} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal(ready && queryData(query))
          return <div />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [items, setItems] = createSignal()
          return <button onClick={() => setItems(query.data.items)} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(deep([queryData(query)]))} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained(deepData({ data: query.data }))} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [items, setItems] = createSignal()
          return <button onClick={() => setItems(queryData(query).map((item) => item))} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [items, setItems] = createSignal()
          return <button onClick={() => setItems([...query.data])} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
      {
        code: `function Panel() {
          const query = useQuery(() => ({ queryKey: ["x"], queryFn }))
          const [retained, setRetained] = createSignal()
          return <button onClick={() => setRetained({ data: queryData(query) })} />
        }`,
        errors: [{ messageId: "unsnapshottedQuerySignal" }],
      },
    ],
  }
)

tester.run("no-for-key-map-lookup", rule("no-for-key-map-lookup"), {
  valid: [
    // Keyed <For> binds each row and its value to the same lifetime.
    `function Feed(props) {
      const timeline = createMemo(() => buildTimeline(props.messages))
      return <For each={timeline()} keyed={(row) => row.key}>{(row) => <Row entry={row()} />}</For>
    }`,
    // Optional enrichment lookup on an independent ID list (not a .map() key
    // projection and not non-null asserted).
    `function FolderList(props) {
      return (
        <For each={props.group.threadIds}>
          {(threadId) => <span>{sessionById().get(threadId)?.title || "Chat"}</span>}
        </For>
      )
    }`,
    // Independent ID list (not a .map() key projection), even with a non-null assertion
    // against an unrelated stable lookup map.
    {
      filename: "MemberList.tsx",
      code: `function MemberList(props: { ids: string[] }) {
        return (
          <For each={props.ids}>
            {(id) => <MemberCard member={members().get(id)!} />}
          </For>
        )
      }`,
    },
    // Key-list bindings are lexically scoped: another component reusing the same name
    // for a non-projection accessor must not be flagged.
    `function ComponentA(props) {
      const ids = createMemo(() => props.items.map((item) => item.id))
      return <For each={ids()} keyed={(id) => id}>{(id) => <span>{id()}</span>}</For>
    }
    function ComponentB(props) {
      const ids = () => props.rawIds
      return <For each={ids()}>{(id) => <span>{byId().get(id)?.label}</span>}</For>
    }`,
    // Reassigned let bindings are no longer guaranteed to hold a key projection.
    `function Reassigned(props) {
      let ids = createMemo(() => props.items.map((item) => item.id))
      ids = () => props.fallbackIds
      return <For each={ids()}>{(id) => <span>{byId().get(id)?.label}</span>}</For>
    }`,
    // Static lookup map (not a reactive accessor).
    `function Badges(props) {
      const ids = createMemo(() => props.items.map((item) => item.id))
      return <For each={ids()}>{(id) => <span>{STATIC_LABELS.get(id)}</span>}</For>
    }`,
    // Shadowed parameter inside a nested callback does not reference the <For> key.
    `function List(props) {
      const ids = createMemo(() => props.items.map((item) => item.id))
      return <For each={ids()}>{(id) => <Row onLookup={(id) => byId().get(id)} />}</For>
    }`,
  ],
  invalid: [
    // Regression fixture: ChatFeed.tsx pre-PR #5403 (DITTO-2275).
    {
      code: `function ServerMessages(props) {
        const timeline = createMemo(() => buildChatTimeline(props.messages))
        const timelineKeys = createMemo(() => timeline().map((entry) => entry.key))
        const timelineByKey = createMemo(() => new Map(timeline().map((entry) => [entry.key, entry])))
        return (
          <For each={timelineKeys()}>
            {(entryKey) => {
              const entry = () => timelineByKey().get(entryKey)
              return <Show when={entry()}>{(e) => <Row entry={e()} />}</Show>
            }}
          </For>
        )
      }`,
      errors: [{ messageId: "forKeyMapLookup" }],
    },
    // keyed={false} is still unkeyed (index-based); Solid 2 passes an accessor param.
    {
      code: `function UnkeyedAccessor(props) {
        const keys = createMemo(() => props.items.map((item) => item.id))
        const byKey = createMemo(() => new Map(props.items.map((item) => [item.id, item])))
        return (
          <For each={keys()} keyed={false}>
            {(key) => <ItemRow item={byKey().get(key())} />}
          </For>
        )
      }`,
      errors: [{ messageId: "forKeyMapLookup" }],
    },
    // keyed={false} with bare key identifier lookup.
    {
      code: `function UnkeyedBare(props) {
        const keys = createMemo(() => props.items.map((item) => item.id))
        const byKey = createMemo(() => new Map(props.items.map((item) => [item.id, item])))
        return (
          <For each={keys()} keyed={false}>
            {(key) => <ItemRow item={byKey().get(key)} />}
          </For>
        )
      }`,
      errors: [{ messageId: "forKeyMapLookup" }],
    },
    // Inline .map() key projection with Map lookup.
    {
      code: `function Items(props) {
        const itemsByKey = createMemo(() => new Map(props.items.map((item) => [item.id, item])))
        return (
          <For each={props.items.map((item) => item.id)}>
            {(key) => {
              const item = () => itemsByKey().get(key)
              return <ItemRow item={item()} />
            }}
          </For>
        )
      }`,
      errors: [{ messageId: "forKeyMapLookup" }],
    },
  ],
})

tester.run("no-local-focus-restore", rule("no-local-focus-restore"), {
  valid: [
    {
      filename: "src/components/workflows/WorkflowEditor.tsx",
      code: `import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
        onSettled(() => scheduleRestoreFocusIfDropped(() => viewHeading))`,
    },
    {
      filename: "src/lib/restoreFocusIfDropped.ts",
      code: `export function isFocusDropped() {
        const active = document.activeElement
        return !active || active === document.body
      }`,
    },
    {
      filename: "src/components/QuickSearch.tsx",
      code: `const active = document.activeElement
        if (active instanceof HTMLElement && active !== document.body) keep(active)`,
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `function rowReady(active, row) {
        if (active !== document.body && row.isConnected) return true
        return false
      }`,
    },
    {
      filename: "packages/video-engine/src/record-lib.ts",
      code: `const el = document.activeElement
        if (!el || el === document.body) return null`,
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        function handler(active, row) {
          if (active !== document.body && row.isConnected) return true
          return false
        }`,
    },
    {
      filename: "src/components/ui/popover.tsx",
      code: `if (event.target.closest(".menu") || document.activeElement === document.body) {
          trigger.focus()
        }`,
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `function stillConnected(row) {
          return document.activeElement !== document.body && row.isConnected
        }`,
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        if (!active || active === document.body) {
          button.addEventListener("click", () => other.focus())
        }`,
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        function handler({ active }) {
          return !active || active === document.body
        }`,
    },
  ],
  invalid: [
    {
      filename: "src/components/workflows/WorkflowEditor.tsx",
      code: `onSettled(() => {
        const frame = requestAnimationFrame(() => {
          const active = document.activeElement
          if (active && active !== document.body && active.isConnected) return
          if (viewHeading?.isConnected) viewHeading.focus({ preventScroll: true })
        })
        return () => cancelAnimationFrame(frame)
      })`,
      errors: [{ messageId: "localFocusRestore" }],
    },
    {
      filename: "src/components/notifications/NotificationsPanel.tsx",
      code: `function focusWasDropped() {
        const active = document.activeElement
        return !active || active === document.body || !!active.closest("[inert]")
      }`,
      errors: [
        { messageId: "localFocusRestore" },
        { messageId: "localFocusRestore" },
      ],
    },
    {
      filename: "src/components/SubjectSurface.tsx",
      code: `function subjectFocusWasDropped() {
        const active = document.activeElement
        return !active || active === document.body
      }`,
      errors: [
        { messageId: "localFocusRestore" },
        { messageId: "localFocusRestore" },
      ],
    },
    {
      filename: "src/components/notifications/NotificationsPanel.tsx",
      code: `function isFocusDropped() {
        const active = document.activeElement
        return !active || active === document.body || !!active.closest("[inert]")
      }`,
      errors: [
        { messageId: "localFocusRestore" },
        { messageId: "localFocusRestore" },
      ],
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        if (!active || active === document.body || active === document.documentElement) {
          rootRef.focus({ preventScroll: true })
        }`,
      errors: [{ messageId: "localFocusRestore" }],
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        if (!active || active === document.body) {
          requestAnimationFrame(() => rootRef.focus({ preventScroll: true }))
        }`,
      errors: [{ messageId: "localFocusRestore" }],
    },
    {
      filename: "src/components/files/FilePreview.tsx",
      code: `const active = document.activeElement
        if (!active || active === document.body) {
          ;(() => rootRef.focus({ preventScroll: true }))()
        }`,
      errors: [{ messageId: "localFocusRestore" }],
    },
    {
      filename: "src/components/workflows/WorkflowEditor.tsx",
      code: `function focusStillLive() {
          const active = document.activeElement
          return active !== document.body && active.isConnected
        }`,
      errors: [{ messageId: "localFocusRestore" }],
    },
  ],
})

tester.run("no-loading-disabled-button", rule("no-loading-disabled-button"), {
  valid: [
    {
      filename: "src/components/chat-message/MemoryResultCard.tsx",
      code: `<button type="button" aria-disabled={isMemoryLoading() ? "true" : undefined} aria-busy={isMemoryLoading() ? "true" : undefined}>Open</button>`,
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<Button disabled={isMemoryLoading()}>Open</Button>`,
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={!title.trim()}>Save</button>`,
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={!document.saved()}>Open</button>`,
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={!canSubmit()}>Save</button>`,
    },
    {
      filename: "src/desktop/chat-sync.tsx",
      code: `<button type="button" disabled={isLoading()}>Sync</button>`,
    },
  ],
  invalid: [
    {
      filename: "src/components/chat-message/MemoryResultCard.tsx",
      code: `<button type="button" disabled={isMemoryLoading()}>Open</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/PastSubjectSurface.tsx",
      code: `<button type="button" disabled={isMemoryLoading(memory().pairId)}>View</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={busy()}>Save</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={isSaving()}>Save</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={isSubmitting()}>Save</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={isMemoryLoading()}>Open</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
    {
      filename: "src/components/NewCard.tsx",
      code: `<button type="button" disabled={status === "PENDING"}>Save</button>`,
      errors: [{ messageId: "loadingDisabledButton" }],
    },
  ],
})

tester.run("no-raw-error-message", rule("no-raw-error-message"), {
  valid: [
    {
      filename: "src/hooks/useMCPServers.ts",
      code: `notifyError(error, t, { operation: t(msg("Failed to create MCP server")) })`,
    },
    {
      filename: "src/hooks/useRecipes.ts",
      code: `toast.error(t(msg("Server name is required")))`,
    },
  ],
  invalid: [
    {
      filename: "src/hooks/PastMCPServers.ts",
      code: `toast.error(error.message || t(msg("Failed to create MCP server")))`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
    {
      filename: "src/hooks/PastAppStore.ts",
      code: `toast.error(e.message || t(msg("Failed to create Space")))`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
    {
      filename: "src/hooks/PastChatAgents.ts",
      code: `toast.error(err instanceof Error ? err.message : t(msg("Accept failed")))`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
    {
      filename: "src/hooks/PastKnowledgeGraphs.ts",
      code: `toast.error(getErrorMessage(error))`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
    {
      filename: "src/hooks/PastMemoryDeletion.ts",
      code: `toast.error(result.message, { id: toastId })`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
    {
      filename: "src/hooks/PastComputedMessage.ts",
      code: `toast.error(caught["message"])`,
      errors: [{ messageId: "rawErrorMessage" }],
    },
  ],
})

tester.run("no-inline-composing-key", rule("no-inline-composing-key"), {
  valid: [
    {
      filename: "src/components/agents/PixelAvatarPicker.tsx",
      code: `import { isComposingKey } from "@/lib/isComposingKey"
        if (isComposingKey(event)) return`,
    },
    {
      filename: "src/lib/isComposingKey.ts",
      code: `export const isComposingKey = (event: KeyboardEvent) =>
        event.isComposing || event.keyCode === 229`,
    },
    {
      filename: "src/components/apps/CatalogCategoryPicker.test.tsx",
      code: `for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        fireEvent.keyDown(search, { key: "Enter", ...ime })
      }
      expect(event.keyCode === 229).toBe(true)`,
    },
    {
      filename: "src/components/SendMessage.tsx",
      code: `if (event.isComposing) return`,
    },
  ],
  invalid: [
    {
      // PR #6588 Pixel avatar
      filename: "src/components/agents/PixelAvatarPicker.tsx",
      code: `if (event.isComposing || event.keyCode === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6346 sidebar section names
      filename: "src/components/shell/BotSidebar.tsx",
      code: `if (event.isComposing || event.keyCode === 229) {
        return
      }`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6334 workflow title
      filename: "src/components/workflows/WorkflowEditor.tsx",
      code: `if (e.isComposing || e.keyCode === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6327 file rename
      filename: "src/components/files/FilePreview.tsx",
      code: `if (event.isComposing || event.keyCode === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6227 category navigation
      filename: "src/components/apps/CatalogCategoryPicker.tsx",
      code: `if (event.isComposing || event.keyCode === 229) {
        event.preventDefault()
        return
      }`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6418 memories subject drafts
      filename: "src/components/SubjectSurface.tsx",
      code: `if (e.isComposing || e.keyCode === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6425 todos
      filename: "src/screens/Todos.tsx",
      code: `if (
        event.key !== "Escape" ||
        event.isComposing ||
        event.keyCode === 229
      )
        return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6338 modal Escape
      filename: "src/lib/modal-accessibility.ts",
      code: `if (event.isComposing || event.keyCode === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      // PR #6342 settings Escape
      filename: "src/lib/fieldOwnsEscape.ts",
      code: `if (event.isComposing || event.keyCode === 229) return true`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      filename: "src/components/agents/CustomizeAgentModal.tsx",
      code: `if (event.key !== "Enter" || event.isComposing) return
        if (event.keyCode === 229 || event.shiftKey) event.preventDefault()`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      filename: "src/components/threads/NewThreadModal.tsx",
      code: `if (event.keyCode !== 229 && !event.shiftKey) void handleSave()`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      filename: "src/components/agents/PixelAvatarPicker.tsx",
      code: `if (event["keyCode"] === 229) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      filename: "src/components/agents/PixelAvatarPicker.tsx",
      code: `if (event.keyCode === 0xe5) return`,
      errors: [{ messageId: "inlineComposingKey" }],
    },
    {
      filename: "src/components/workflows/WorkflowEditor.tsx",
      code: `function isComposingKey(event) {
        return event.isComposing || event.keyCode === 229
      }`,
      errors: [
        { messageId: "inlineComposingKey" },
        { messageId: "inlineComposingKey" },
      ],
    },
  ],
})

it("keeps the old pending-guard rule name as a compatibility alias", () => {
  expect(plugin.rules["require-pending-guarded-query-data"]).toBe(
    plugin.rules["require-guarded-query-data"]
  )
})
