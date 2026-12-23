import { getShareBaseURL } from "@/lib/apiBase"
import { useQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const summary = z.object({ title: z.string(), description: z.string() })

export function usePublicSpaceSummary(handle: Accessor<string | null>) {
  return useQuery(() => ({
    queryKey: ["public-space", handle()],
    enabled: Boolean(handle()),
    queryFn: () =>
      fetchDittoAPIOrThrow(
        "/api/v4/public-spaces/summary?" +
          new URLSearchParams({ handle: handle() ?? "" }),
        summary,
        { method: "GET" }
      ),
    retry: false,
    gcTime: 0,
  }))
}

const publishedGraph = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string(),
      description: z.string().optional(),
      pairCount: z.number().optional(),
      url: z.url({ protocol: /^https$/ }).optional(),
    })
  ),
  edges: z.array(
    z.object({
      src: z.string(),
      dst: z.string(),
      weight: z.number().optional(),
    })
  ),
})

export function usePublishedGraph(handle: Accessor<string | null>) {
  return useQuery(() => {
    const target = handle()
    const origin = getShareBaseURL()
    return {
      queryKey: ["public-space-graph", origin, target],
      enabled: !!target,
      queryFn: async ({ signal }) => {
        const url = new URL("/api/public/graph", origin)
        url.searchParams.set("handle", target ?? "")
        const response = await fetch(url, {
          signal,
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
        })
        if (!response.ok) throw new Error("Space preview unavailable")
        const { nodes, edges } = publishedGraph.parse(await response.json())
        const ids = new Set(nodes.map((node) => node.id))
        return {
          nodes,
          edges: edges.filter((edge) => ids.has(edge.src) && ids.has(edge.dst)),
        }
      },
      retry: false,
      gcTime: 0,
    }
  })
}
