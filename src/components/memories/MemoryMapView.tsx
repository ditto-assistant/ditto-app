import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  refresh,
} from "solid-js"
import SpaceGraph from "../space-graph/SpaceGraph"
import {
  getKGGraph,
  getKGGraphCluster,
  getKGGraphUnclustered,
  type GraphNode,
  type KGGraph,
  searchSubjects,
} from "@/api/kg"
import { DittoHTTPError } from "@/types/errors"
import { BrandIcon } from "@/components/shell/Brand"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { useMemoryViewMode } from "./useMemoryViewMode"
const OFF_MAP_SEARCH_DELAY_MS = 300
interface MemoryMapViewProps {
  compactSmallGraph?: boolean
  cluster?: { id: number; fingerprint: string }
  // Show the subjects outside every cluster instead of one cluster.
  unclustered?: boolean
  onStale?: () => void
}

const MemoryMapView: Component<MemoryMapViewProps> = (props) => {
  // Keyed on the RESOLVED kg_id (not the short ?graph= alias) so the atlas reads
  // the active graph's OWNER namespace — a transferred/company graph's pairs live
  // under the original owner's kg_id, so the alias would resolve to the caller's
  // empty namespace and render an empty map. See useAtlasStatus for rationale.
  const activeKgID = useActiveGraphKgID()
  const memoryCount = useMemoryCount()
  const graphSource = createMemo(() => ({
    kg: activeKgID(),
    cluster: props.cluster,
    unclustered: props.unclustered ?? false,
  }))
  const request = createMemo(async () => {
    const source = graphSource()
    const { kg, cluster, unclustered } = source
    if (kg === undefined) return { source, value: undefined, error: undefined }
    try {
      const value = await (async (): Promise<KGGraph> => {
        const res = unclustered
          ? await getKGGraphUnclustered(kg)
          : cluster
            ? await getKGGraphCluster(kg, cluster.id, cluster.fingerprint)
            : await getKGGraph({
                limit: 80,
                maxEdges: 300,
                minWeight: 0.02,
                kg,
              })
        if (res.err) {
          if (
            cluster &&
            res.err instanceof DittoHTTPError &&
            res.err.status === 409
          ) {
            props.onStale?.()
          }
          throw res.err
        }
        return res.ok ?? { nodes: [], edges: [] }
      })()
      return { source, value, error: undefined }
    } catch (error) {
      return { source, value: undefined, error }
    }
  })
  const [settled, setSettled] = createSignal<ReturnType<typeof request>>()
  createEffect(request, (value) => {
    setSettled(value)
  })
  const data = {
    get loading() {
      return !settled() || settled()?.source !== graphSource()
    },
    get state() {
      return this.loading ? "pending" : this.error ? "errored" : "ready"
    },
    get error() {
      return settled()?.source === graphSource() ? settled()?.error : undefined
    },
  }
  const refetch = () => refresh(request)
  // Keep settled graph data outside the async graph so polling never remounts Sigma.
  const graphData = (): KGGraph | undefined =>
    settled()?.source === graphSource() ? settled()?.value : undefined
  // Background subject generation does not change this view's graph key.
  // Recheck an empty, whole-graph map until saved memories have subjects.
  createEffect(
    () =>
      !props.cluster &&
      !props.unclustered &&
      !memoryCount.loading &&
      memoryCount.count > 0 &&
      !data.loading &&
      !data.error &&
      (graphData()?.nodes.length ?? 0) === 0,
    (shouldPoll) => {
      if (!shouldPoll) {
        return
      }
      const refreshIfVisible = () => {
        if (document.visibilityState === "visible" && !data.loading) {
          void refetch()
        }
      }
      const interval = window.setInterval(refreshIfVisible, 30_000)
      document.addEventListener("visibilitychange", refreshIfVisible)
      return () => {
        window.clearInterval(interval)
        document.removeEventListener("visibilitychange", refreshIfVisible)
      }
    }
  )
  const [query, setQuery] = createSignal("")
  const [viewMode, setViewMode] = useMemoryViewMode("ditto:memory-subject-view")
  // The map draws a bounded set of subjects (one cluster, or the strongest
  // ones), so "Find a subject" over its nodes alone misses subjects the graph
  // has: an account merge brought in subjects with one memory each that no
  // view drew (DITTO-2918). Ask the server too, across the whole graph, and
  // offer what the map lacks.
  const [offMapFound, setOffMapFound] = createSignal<{
    query: string
    kg: string
    nodes: GraphNode[]
  }>()
  let offMapSeq = 0
  createEffect(
    () => ({ q: query().trim(), kg: activeKgID() }),
    ({ q, kg }) => {
      const seq = ++offMapSeq
      if (q.length < 2 || kg === undefined) {
        setOffMapFound(undefined)
        return
      }
      const timer = window.setTimeout(() => {
        void searchSubjects({ query: q, topK: 6, minSimilarity: 0.3, kg })
          .then((res) => {
            if (seq !== offMapSeq) return
            setOffMapFound({
              query: q,
              kg,
              nodes: (res.ok?.results ?? []).map((subject) => ({
                id: subject.id,
                title: subject.subjectText,
                description: subject.description ?? "",
                pairCount: subject.pairCount ?? 0,
                isKey: subject.isKeySubject ?? false,
              })),
            })
          })
          .catch(() => {
            // A failed search offers nothing rather than an older answer.
            if (seq === offMapSeq) setOffMapFound(undefined)
          })
      }, OFF_MAP_SEARCH_DELAY_MS)
      return () => window.clearTimeout(timer)
    }
  )
  const offMapMatches = createMemo((): GraphNode[] => {
    const found = offMapFound()
    if (!found || found.query !== query().trim() || found.kg !== activeKgID())
      return []
    const onMap = new Set((graphData()?.nodes ?? []).map((n) => n.id))
    return found.nodes.filter((n) => !onMap.has(n.id))
  })

  // Hand off to the full Subjects tab (deep detail, edit, linked memories).
  const openFullSubject = (s: GraphNode) => {
    requestSubjectView({
      id: s.id,
      name: s.title,
      description: s.description,
      pairCount: s.pairCount,
    })
  }

  return (
    <SpaceGraph
      data={graphData()}
      host={{
        data,
        memoryCount,
        refetch,
        query,
        setQuery,
        viewMode,
        setViewMode,
        openFullSubject,
        offMapMatches,
        BrandIcon,
      }}
      compactSmallGraph={props.compactSmallGraph}
    />
  )
}
export default MemoryMapView
