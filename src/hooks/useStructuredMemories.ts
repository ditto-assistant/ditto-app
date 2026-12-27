import type { Accessor } from "solid-js"
import {
  structuredMemoriesUrl,
  type StructuredMemoryFilter,
  StructuredMemoryListSchema,
} from "@/api/structuredMemories"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const STRUCTURED_MEMORIES_KEY = "structuredMemories"

/** A space's labeled memories, most important first. */
export function useStructuredMemories(
  kgId: Accessor<string | undefined>,
  filter: Accessor<StructuredMemoryFilter>
) {
  return useDittoQuery({
    queryKey: () => [
      STRUCTURED_MEMORIES_KEY,
      kgId(),
      filter().kind ?? "",
      filter().repo ?? "",
      filter().author ?? "",
      filter().minImportance ?? 0,
    ],
    url: () => structuredMemoriesUrl(kgId() ?? "", filter()),
    schema: StructuredMemoryListSchema,
    // undefined is a graph that has not resolved yet; "" is Personal Main.
    enabled: () => kgId() !== undefined,
    retry: false,
    staleTime: 30_000,
  })
}
