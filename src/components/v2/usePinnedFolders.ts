import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import type { V2FileCategory } from "./v2FilesState"

const [revision, setRevision] = createSignal(0)
const valid = new Set(["recents", "docs", "projects", "images", "audio"])
export function readPinnedFolders(
  uid: string,
  graph: string
): V2FileCategory[] {
  try {
    const values: unknown = JSON.parse(
      localStorage.getItem(
        `ditto:pinned-folders:${JSON.stringify([uid, graph])}`
      ) ?? "[]"
    )
    return Array.isArray(values)
      ? [
          ...new Set(
            values.filter(
              (id): id is V2FileCategory =>
                typeof id === "string" && valid.has(id)
            )
          ),
        ]
      : []
  } catch {
    return []
  }
}
export function usePinnedFolders() {
  const auth = useAuth()
  const graph = useActiveGraphKgID()
  const items = createMemo(() => {
    revision()
    const uid = auth.user()?.uid
    const kg = graph()
    return uid && kg !== undefined ? readPinnedFolders(uid, kg) : []
  })
  onMount(() => {
    const changed = (event: StorageEvent) => {
      if (event.key?.startsWith("ditto:pinned-folders:"))
        setRevision((value) => value + 1)
    }
    window.addEventListener("storage", changed)
    onCleanup(() => window.removeEventListener("storage", changed))
  })
  return {
    items,
    isPinned: (id: V2FileCategory) => items().includes(id),
    toggle: (id: V2FileCategory) => {
      const uid = auth.user()?.uid,
        kg = graph()
      if (!uid || kg === undefined) return
      const next = items().includes(id)
        ? items().filter((item) => item !== id)
        : [...items(), id]
      try {
        localStorage.setItem(
          `ditto:pinned-folders:${JSON.stringify([uid, kg])}`,
          JSON.stringify(next)
        )
        setRevision((value) => value + 1)
      } catch {
        /* Storage unavailable: retain existing truthful state. */
      }
    },
  }
}
