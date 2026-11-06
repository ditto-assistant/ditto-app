import { createMemo } from "solid-js"
import { RecentArtifactsPageSchema } from "@/api/agentArtifacts"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAgentJobsList } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { homeActivity, homeThreads, homeTimestamp } from "@/lib/continueHome"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Bounded, authenticated sources. No corpus download or per-agent fan-out. */
export function useContinueHome() {
  const auth = useAuth()
  const graph = useActiveGraphState()
  const threads = useThreads()
  const subjects = useTopSubjects()
  const jobs = useAgentJobsList()
  const filesQuery = (kind: "image" | "doc", limit: number) =>
    useDittoQuery({
      queryKey: () => [
        "agent-artifacts",
        "continue-home",
        kind,
        graph().ready ? graph().kgID : undefined,
      ],
      url: () => {
        const params = new URLSearchParams({ kind, limit: String(limit) })
        if (graph().kgID) params.set("kg", graph().kgID)
        return `/api/v5/artifacts/recent?${params}`
      },
      schema: RecentArtifactsPageSchema,
      enabled: () => graph().ready,
      staleTime: 60_000,
      refetchOnWindowFocus: true,
      retry: 1,
    })
  const images = filesQuery("image", 6)
  const documents = filesQuery("doc", 5)
  const scopedJobs = createMemo(() =>
    graph().ready
      ? (queryData(jobs)?.jobs ?? [])
          .filter(
            (job) => job.kgId === graph().kgID && homeActivity(job.status)
          )
          .slice()
          .sort(
            (a, b) => homeTimestamp(b.updatedAt) - homeTimestamp(a.updatedAt)
          )
      : []
  )
  return {
    graph,
    name: () => auth.user()?.displayName?.trim().split(/\s+/)[0] ?? "",
    threads: () =>
      graph().ready ? homeThreads(threads.sessions(), graph().kgID) : [],
    threadsPending: threads.isPending,
    worlds: () =>
      graph().ready
        ? subjects
            .topSubjects()
            .filter((subject) => !subject.pending)
            .slice(0, 4)
        : [],
    worldsPending: subjects.isPending,
    images: () =>
      graph().ready
        ? (queryData(images)?.items ?? []).filter(
            (file) => file.kgId === graph().kgID
          )
        : [],
    imagesPending: () => images.isPending,
    documents: () =>
      graph().ready
        ? (queryData(documents)?.items ?? []).filter(
            (file) => file.kgId === graph().kgID
          )
        : [],
    documentsPending: () => documents.isPending,
    jobs: scopedJobs,
    jobsPending: () => jobs.isPending,
    errors: () => [
      ...(threads.isError() ? ["chats"] : []),
      ...(subjects.error() ? ["memory themes"] : []),
      ...(jobs.isError ? ["task activity"] : []),
      ...(images.isError ? ["photos"] : []),
      ...(documents.isError ? ["files"] : []),
    ],
    refresh: () =>
      Promise.allSettled([
        threads.refetchThreads(),
        subjects.refetch(),
        jobs.refetch(),
        images.refetch(),
        documents.refetch(),
      ]),
  }
}
