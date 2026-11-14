import { useQueryClient } from "@tanstack/solid-query"
import {
  ECHO_FEATURE,
  type EchoAnswerInput,
  type EchoRound,
  EchoRoundSchema,
  echoStatusPath,
  EchoStatusSchema,
  echoTodayPath,
  postEchoAnswer,
} from "@/api/echo"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Whether Echo is on for this account. */
export const useEchoEnabled = () => useFeature(ECHO_FEATURE)

/**
 * The Home card's read: streak and today's progress. It never generates a
 * round, so showing Home costs no inference.
 */
export function useEchoStatus() {
  const graph = useActiveGraphState()
  const enabled = useEchoEnabled()
  return useDittoQuery({
    queryKey: () => [
      "echo",
      "status",
      graph().ready ? graph().kgID : undefined,
    ],
    url: () => echoStatusPath(graph().kgID || undefined),
    schema: EchoStatusSchema,
    enabled: () => enabled() && graph().ready,
    staleTime: 60_000,
    retry: 1,
  })
}

const todayKey = (kgID: string | undefined) => ["echo", "today", kgID]

/** Today's round. The first open of a day builds it on the server. */
export function useEchoToday() {
  const graph = useActiveGraphState()
  const enabled = useEchoEnabled()
  return useDittoQuery({
    queryKey: () => todayKey(graph().ready ? graph().kgID : undefined),
    url: () => echoTodayPath(graph().kgID || undefined),
    schema: EchoRoundSchema,
    enabled: () => enabled() && graph().ready,
    // A round only changes when the player answers, and answers write the
    // cache directly.
    staleTime: 5 * 60_000,
    retry: 1,
  })
}

/**
 * Records an answer and adopts the server's round, which is the only place
 * the answer and the memory text come from.
 */
export function useEchoAnswer() {
  const graph = useActiveGraphState()
  const client = useQueryClient()
  const { user } = useAuth()
  return async (input: EchoAnswerInput): Promise<EchoRound> => {
    const kgID = graph().kgID || undefined
    const result = await postEchoAnswer(input, kgID)
    if (result.err) throw result.err
    const uid = user()?.uid
    client.setQueryData([...todayKey(graph().kgID), uid], result.ok)
    void client.invalidateQueries({ queryKey: ["echo", "status"] })
    return result.ok
  }
}
