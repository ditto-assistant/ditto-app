import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import { type Accessor, untrack } from "solid-js"
import { SessionSchema } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"

/**
 * A thread's tool allow-list (`metadata.allowed_tools`), read from the thread
 * itself.
 *
 * The chat sidebar carries only compact metadata, so its copy of a thread has
 * no allow-list; the session endpoint has the real one. Returns `undefined`
 * while it is unknown (not asked yet, loading, or failed) — callers treat that
 * as "not known", not as "unrestricted".
 */
export function useThreadToolPolicy(
  threadId: Accessor<string | null>,
  enabled: Accessor<boolean>
): Accessor<
  | { status: "pending" | "failed" }
  | { status: "known"; tools: readonly string[] | null }
> & { refetch: () => Promise<unknown> } {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const query = useQuery(() => ({
    queryKey: [
      "thread-tool-policy",
      user()?.uid ?? "",
      kgID() ?? "",
      threadId() ?? "",
    ] as const,
    enabled:
      enabled() &&
      !!user()?.uid &&
      !!threadId() &&
      !isOptimisticAgentId(threadId()) &&
      kgID() !== undefined,
    queryFn: async ({ queryKey }) => {
      const [, uid, kg, id] = queryKey
      const params = kg ? `?kg=${encodeURIComponent(kg)}` : ""
      const session = await fetchDittoAPIOrThrow(
        `/api/v3/users/${encodeURIComponent(uid)}/sessions/${encodeURIComponent(id)}${params}`,
        SessionSchema
      )
      // null = the thread allows every authorized tool.
      return session.metadata?.allowed_tools ?? null
    },
    staleTime: 30_000,
    retry: false,
  }))
  const policy = (): ReturnType<
    Accessor<
      | { status: "pending" | "failed" }
      | { status: "known"; tools: readonly string[] | null }
    >
  > => {
    void threadId()
    void query.dataUpdatedAt
    if (query.status === "error") return { status: "failed" }
    if (query.status !== "success") return { status: "pending" }
    const tools = untrack(() => queryData(query))
    return { status: "known", tools: Array.isArray(tools) ? tools : null }
  }
  return Object.assign(policy, { refetch: () => query.refetch() })
}
