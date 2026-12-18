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
