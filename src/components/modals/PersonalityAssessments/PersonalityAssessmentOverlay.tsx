import { queryData } from "@/lib/queryData"
import {
  AlertCircle,
  Award,
  Brain,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Heart,
  Info,
  Loader2,
  MessageSquare,
  Sparkles,
  Star,
  Timer,
  User,
  UserCheck,
  Users,
  Zap,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  Match,
  Show,
  snapshot,
  Switch,
} from "solid-js"
import { createStore } from "solid-js"
import { toast } from "@/lib/toast"
import { triggerPersonalityAssessment } from "@/api/personalitySync"
import PersonalityInfoDialog from "@/components/PersonalityInfoDialog"
import Modal from "@/components/modals/Modal"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import Spinner from "@/components/ui/Spinner"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { ModalId } from "@/hooks/useModal"
import {
  usePersonalityJobStatus,
  usePersonalityLastSync,
} from "@/hooks/usePersonalitySyncStatus"
import { track } from "@/lib/analytics"
import { formatDateTime, formatShortDateTime } from "@/lib/time"
import { cn } from "@/lib/utils"
import { BigFivePentagon } from "./components/BigFivePentagon"
import BigFiveResults from "./components/BigFiveResults"
import DISCResults from "./components/DISCResults"
import MBTIResults from "./components/MBTIResults"
import { usePersonalityAssessments } from "./hooks/usePersonalityAssessments"
import {
  BigFiveResults as BigFiveResultsType,
  DISCResults as DISCResultsType,
  MBTIResults as MBTIResultsType,
  PersonalityAssessment,
} from "./types/assessmentTypes"

interface LastSyncStatus {
  canSync: boolean
  lastSyncTime: string | null
  hoursUntilNextSync: number
  isProcessing?: boolean
  status?: string | null
}

export default function PersonalityAssessmentOverlay() {
  const t = useT()
  const { user } = useAuth()
  const { count: messageCount, loading: memoryCountLoading } = useMemoryCount()
  const personalityAssessments = usePersonalityAssessments()
  const jobStatusQuery = usePersonalityJobStatus()
  const lastSyncQuery = usePersonalityLastSync()
  const [selectedAssessment, setSelectedAssessment] =
    createSignal<PersonalityAssessment | null>(null)
  const [showInfoModal, setShowInfoModal] = createSignal(false)
  const [infoModalReturnFocusTo, setInfoModalReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  const [lastHandledJobState, setLastHandledJobState] = createSignal<
    string | null
  >(null)
  const [expandedCards, setExpandedCards] = createStore<boolean[]>([])
  const toggleCard = (index: number) => {
    setExpandedCards((cards) => {
      cards[index] = !cards[index]
    })
  }

  // Derive sync state from API data (JobStatus has nested status object)
  const isSyncing = createMemo(() => {
    if (jobStatusQuery.isPending) return false
    return (
      queryData(jobStatusQuery)?.status?.status === "processing" ||
      queryData(jobStatusQuery)?.status?.status === "pending"
    )
  })
  const syncStatus = createMemo(() => {
    if (jobStatusQuery.isPending) return null
    return queryData(jobStatusQuery)?.status?.errorMessage || null
  })

  // Combine rate limit data with job status for full sync status
  const lastSyncStatus = createMemo((): LastSyncStatus | null => {
    if (lastSyncQuery.isPending || jobStatusQuery.isPending) return null
    const lastSyncData = queryData(lastSyncQuery)?.rateLimit
    const jobStatusData = queryData(jobStatusQuery)
    const jobStatus = jobStatusData?.status

    // Need at least one data source
    if (!lastSyncData && !jobStatusData) return null

    const isProcessing =
      jobStatus?.status === "processing" || jobStatus?.status === "pending"

    return {
      canSync: lastSyncData?.canRun ?? !isProcessing,
      lastSyncTime:
        lastSyncData?.lastAssessmentTime ?? jobStatus?.startedAt ?? null,
      hoursUntilNextSync: lastSyncData?.hoursRemaining ?? 24,
      isProcessing,
      status: jobStatus?.status ?? null,
    }
  })

  // Use memory count from the dedicated hook
  const hasEnoughMessages = createMemo(() => messageCount >= 30)

  // Consolidated loading state for cleaner Switch/Match conditions
  const isLoading = createMemo(
    () =>
      personalityAssessments.loading ||
      memoryCountLoading ||
      lastSyncQuery.isPending
  )

  // Handle sync completion
  createEffect(
    () => {
      const status = queryData(jobStatusQuery)?.status
      return status ? deep(status) : undefined
    },
    (jobData) => {
      if (!jobData) return

      const jobStateKey = [
        jobData.status,
        jobData.startedAt ?? "",
        jobData.completedAt ?? "",
        jobData.errorMessage ?? "",
      ].join("|")

      if (jobStateKey === lastHandledJobState()) return

      if (jobData.status === "completed") {
        setLastHandledJobState(jobStateKey)
        personalityAssessments.refetch()
      } else if (jobData.status === "error") {
        setLastHandledJobState(jobStateKey)
        toast.error(
          jobData.errorMessage ||
            t(msg("Ditto couldn't update their understanding"))
        )
      } else {
        setLastHandledJobState(null)
      }
    }
  )

  const handleRefresh = () => {
    track("personality", { action: "refresh" })
    personalityAssessments.refetch()
    toast.success(t(msg("Refreshed Ditto's personality understanding")))
  }

  const handleStartAssessment = async () => {
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error(t(msg("Please log in to update Ditto's understanding")))
      return
    }

    if (!hasEnoughMessages()) {
      toast.error(
        t(
          msg(
            "Ditto needs more conversations to understand your personality. You have {{count}} memories - share 30 to unlock insights!"
          ),
          { count: messageCount }
        )
      )
      return
    }

    // Check rate limiting
    const currentLastSyncStatus = lastSyncStatus()
    if (currentLastSyncStatus && !currentLastSyncStatus.canSync) {
      toast.error(
        t(
          msg("Ditto can update their understanding again in {{hours}} hours"),
          {
            hours: currentLastSyncStatus.hoursUntilNextSync.toFixed(1),
          }
        )
      )
      return
    }

    // Prevent starting if already in progress
    if (isSyncing()) {
      toast.info(t(msg("Ditto is already getting to know you better")))
      return
    }

    try {
      track("personality", { action: "start_assessment" })
      // Call the backend API to start the assessment job
      // The server manages status updates automatically
      const result = await triggerPersonalityAssessment()

      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to trigger assessment")
      }

      if (!result.ok.success) {
        throw new Error(result.ok.message || "Failed to start assessment")
      }

      // Show success message
      toast.success(
        t(
          msg(
            "Ditto is getting to know you better! Check back in a few minutes."
          )
        )
      )

      // Refetch job status and rate limit to reflect the newly started job
      void jobStatusQuery.refetch()
      void lastSyncQuery.refetch()
    } catch (err) {
      console.error("Failed to start personality assessment:", err)
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to start sync"))
      )
    }
  }

  const getAssessmentGradient = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return "from-[var(--construction-blue)] to-[var(--construction-blue)]/80"
      case "mbti":
        return "from-[var(--construction-purple)] to-[var(--construction-purple)]/80"
      case "disc":
        return "from-[var(--construction-green)] to-[var(--construction-green)]/80"
      default:
        return "from-gray-500 to-gray-400"
    }
  }

  const getFriendlyAssessmentName = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return t(msg("Your Core Nature"))
      case "mbti":
        return t(msg("How You See the World"))
      case "disc":
        return t(msg("Your Connection Style"))
      default:
        return t(msg("Your Personality"))
    }
  }

  const getFriendlyDescription = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return t(msg("The fundamental qualities that shape your personality"))
      case "mbti":
        return t(msg("How you process the world and make decisions"))
      case "disc":
        return t(msg("How you connect and collaborate with others"))
      default:
        return t(msg("Insights about who you are"))
    }
  }

  const getInsightIcon = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return <Sparkles class="h-6 w-6" />
      case "mbti":
        return <Brain class="h-6 w-6" />
      case "disc":
        return <Heart class="h-6 w-6" />
      default:
        return <User class="h-6 w-6" />
    }
  }

  const getUniqueMetric = (assessment: PersonalityAssessment) => {
    switch (assessment.assessment_id) {
      case "big-five": {
        const bigFiveResults = assessment.results as BigFiveResultsType
        if (!bigFiveResults.dimension_scores)
          return {
            value: "N/A",
            label: t(msg("Complexity")),
            description: t(msg("Profile complexity")),
          }

        // Calculate personality complexity based on score variance
        const scores = Object.values(bigFiveResults.dimension_scores).map(
          (d) => d.score
        )
        const avg = scores.reduce((a, b) => a + b, 0) / scores.length
        const variance =
          scores.reduce((sum, score) => sum + Math.pow(score - avg, 2), 0) /
          scores.length
        const complexity = Math.round((variance / 2) * 100) // Scale to 0-100

        return {
          value: `${Math.max(15, Math.min(85, complexity))}%`,
          label: t(msg("Complexity")),
          description: t(msg("How varied your personality dimensions are")),
        }
      }

      case "mbti": {
        const mbtiResults = assessment.results as MBTIResultsType
        if (!mbtiResults.dimension_details)
          return {
            value: "N/A",
            label: t(msg("Clarity")),
            description: t(msg("Type clarity")),
          }

        // Calculate type clarity based on average preference strength
        const strengths = Object.values(mbtiResults.dimension_details).map(
          (d) => d.strength
        )
        const avgClarity =
          strengths.reduce((a, b) => a + b, 0) / strengths.length

        return {
          value: `${Math.round(avgClarity)}%`,
          label: t(msg("Clarity")),
          description: t(msg("How clear your type preferences are")),
        }
      }

      case "disc": {
        const discResults = assessment.results as DISCResultsType
        if (!discResults.dimension_scores)
          return {
            value: "N/A",
            label: t(msg("Balance")),
            description: t(msg("Style balance")),
          }

        // Calculate adaptability based on how balanced the DISC scores are
        const scores = Object.values(discResults.dimension_scores).map(
          (d) => d.percentage
        )
        const maxScore = Math.max(...scores)
        const minScore = Math.min(...scores)
        const balance = 100 - (maxScore - minScore) // Higher when more balanced

        return {
          value: `${Math.round(Math.max(20, Math.min(80, balance)))}%`,
          label: t(msg("Adaptability")),
          description: t(msg("How flexible your interaction style is")),
        }
      }

      default:
        return {
          value: "N/A",
          label: t(msg("Score")),
          description: t(msg("Insight score")),
        }
    }
  }

  const renderInlineResults = (assessment: PersonalityAssessment) => {
    switch (assessment.assessment_id) {
      case "big-five": {
        const bigFiveResults = assessment.results as BigFiveResultsType
        const sortedDimensions = Object.entries(
          bigFiveResults.dimension_scores || {}
        )
          .sort(([, a], [, b]) => b.score - a.score)
          .slice(0, 3)
        return (
          <div class="flex flex-col sm:flex-row sm:items-center gap-4">
            <div class="flex justify-center sm:block">
              <BigFivePentagon results={bigFiveResults} />
            </div>
            <div class="flex-1 min-w-0">
              <h4 class="font-medium text-sm mb-2">
                <T>Your Strongest Qualities</T>
              </h4>
              <div class="space-y-1">
                <For each={sortedDimensions}>
                  {([key, dim]) => (
                    <div class="flex items-center justify-between text-sm min-w-0">
                      <span class="capitalize truncate min-w-0">
                        {compactDimensionName(key)}
                      </span>
                      <div class="flex items-center gap-1 shrink-0 ml-2">
                        <div class="flex shrink-0">
                          <For keyed={false} each={[...Array(5)]}>
                            {(_, i) => (
                              <Star
                                class={cn(
                                  "h-3 w-3",
                                  i < Math.round(dim.score)
                                    ? "text-[var(--construction-highlight)] fill-current"
                                    : "text-gray-300"
                                )}
                              />
                            )}
                          </For>
                        </div>
                        <span class="text-xs text-muted-foreground ml-1 shrink-0">
                          {dim.score.toFixed(1)}/5
                        </span>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </div>
        )
      }

      case "mbti": {
        const mbtiResults = assessment.results as MBTIResultsType
        const dimensionEntries = Object.entries(
          mbtiResults.dimension_details || {}
        )
        return (
          <div class="text-center">
            <div class="mb-3">
              <div class="inline-flex items-center gap-2 px-4 py-2 bg-[var(--construction-purple-light)] rounded-full border border-[var(--construction-purple)]/20 shadow-sm">
                <Brain class="h-4 w-4 text-[var(--construction-purple)]" />
                <span class="text-lg font-bold text-[var(--construction-purple)]">
                  {mbtiResults.personality_type || "Unique"}
                </span>
                <span class="text-sm text-[var(--construction-purple)] opacity-80">
                  <T>Type</T>
                </span>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <For each={dimensionEntries}>
                {([key, details]) => (
                  <div class="flex items-center justify-between p-2 bg-secondary/30 rounded min-w-0">
                    <span class="font-medium shrink-0">
                      {key === "E" ? (
                        <T>Energy</T>
                      ) : key === "S" ? (
                        <T>Info</T>
                      ) : key === "T" ? (
                        <T>Decisions</T>
                      ) : (
                        <T>Structure</T>
                      )}
                    </span>
                    <div class="flex items-center gap-1 min-w-0 ml-2">
                      <span class="text-xs font-medium shrink-0">
                        {details.preference}
                      </span>
                      <div class="w-6 sm:w-8 h-1 bg-gray-200 rounded-full overflow-hidden shrink-0">
                        <div
                          class="h-full bg-[var(--construction-purple)] rounded-full transition-all duration-300"
                          style={{ width: `${details.strength}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        )
      }

      case "disc": {
        const discResults = assessment.results as DISCResultsType
        const dimensionEntries = Object.entries(
          discResults.dimension_scores || {}
        )
        return (
          <div class="space-y-3">
            <div class="flex items-center justify-center gap-2">
              <div class="flex items-center gap-1 px-3 py-1 bg-[var(--construction-green-light)] rounded-full border border-[var(--construction-green)]/20 shadow-sm">
                <Award class="h-3 w-3 text-[var(--construction-green)]" />
                <span class="text-sm font-medium text-[var(--construction-green)]">
                  {discResults.primary_style?.id === "d" ? (
                    <T>Direct</T>
                  ) : discResults.primary_style?.id === "i" ? (
                    <T>Inspiring</T>
                  ) : discResults.primary_style?.id === "s" ? (
                    <T>Supportive</T>
                  ) : discResults.primary_style?.id === "c" ? (
                    <T>Careful</T>
                  ) : (
                    <T>Balanced</T>
                  )}{" "}
                  <T>Leader</T>
                </span>
              </div>
              <div class="flex items-center gap-1 px-3 py-1 bg-[var(--construction-blue-light)] rounded-full border border-[var(--construction-blue)]/20 shadow-sm">
                <Users class="h-3 w-3 text-[var(--construction-blue)]" />
                <span class="text-sm font-medium text-[var(--construction-blue)]">
                  {discResults.secondary_style?.id === "d" ? (
                    <T>Direct</T>
                  ) : discResults.secondary_style?.id === "i" ? (
                    <T>Inspiring</T>
                  ) : discResults.secondary_style?.id === "s" ? (
                    <T>Supportive</T>
                  ) : discResults.secondary_style?.id === "c" ? (
                    <T>Careful</T>
                  ) : (
                    <T>Balanced</T>
                  )}{" "}
                  <T>Support</T>
                </span>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <For each={dimensionEntries}>
                {([key, dim]) => (
                  <div class="flex items-center justify-between p-2 bg-muted/50 rounded min-w-0">
                    <span class="font-medium capitalize shrink-0">
                      {key === "d" ? (
                        <T>Direct</T>
                      ) : key === "i" ? (
                        <T>Inspiring</T>
                      ) : key === "s" ? (
                        <T>Supportive</T>
                      ) : (
                        <T>Careful</T>
                      )}
                    </span>
                    <div class="flex items-center gap-1 min-w-0 ml-2">
                      <div class="w-8 sm:w-12 h-1 bg-gray-200 rounded-full overflow-hidden shrink-0">
                        <div
                          class="h-full bg-[var(--construction-green)] rounded-full transition-all duration-300"
                          style={{ width: `${dim.percentage}%` }}
                        />
                      </div>
                      <span class="text-xs font-medium w-6 sm:w-8 text-right shrink-0">
                        {dim.percentage}%
                      </span>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        )
      }

      default:
        return (
          <div class="text-center text-sm text-muted-foreground">
            <T>Personality insights available</T>
          </div>
        )
    }
  }

  // Determine if sync is available
  const canSync = createMemo(
    () => hasEnoughMessages() && lastSyncStatus()?.canSync && !isSyncing()
  )

  const renderAssessmentResults = (assessment: PersonalityAssessment) => {
    switch (assessment.assessment_id) {
      case "big-five":
        return (
          <BigFiveResults
            results={assessment.results as BigFiveResultsType}
            answers={assessment.answers}
            onBack={() => setSelectedAssessment(null)}
          />
        )
      case "mbti":
        return (
          <MBTIResults
            results={assessment.results as MBTIResultsType}
            answers={assessment.answers}
            onBack={() => setSelectedAssessment(null)}
          />
        )
      case "disc":
        return (
          <DISCResults
            results={assessment.results as DISCResultsType}
            answers={assessment.answers}
            onBack={() => setSelectedAssessment(null)}
          />
        )
      default:
        return (
          <div class="p-4">
            <Button
              variant="outline"
              onClick={() => setSelectedAssessment(null)}
              class="mb-4"
            >
              <T>← Back to Your Insights</T>
            </Button>
            <p>
              <T>This insight type isn&apos;t supported for display yet</T>
            </p>
          </div>
        )
    }
  }

  const sortedAssessments = createMemo(() => {
    return [...personalityAssessments.assessments].sort((a, b) => {
      const order = ["big-five", "mbti", "disc"]
      return order.indexOf(a.assessment_id) - order.indexOf(b.assessment_id)
    })
  })

  /** Short dimension names that fit on narrow/mobile screens */
  const compactDimensionName = (name: string): string => {
    switch (name.toLowerCase()) {
      case "conscientiousness":
        return t(msg("Conscientious"))
      case "openness to experience":
      case "openness":
        return t(msg("Openness"))
      case "agreeableness":
        return t(msg("Agreeable"))
      case "extraversion":
        return t(msg("Extraversion"))
      case "neuroticism":
        return t(msg("Neuroticism"))
      default:
        return name
    }
  }

  // Compact preview for collapsed cards - shows key stats at a glance
  const renderCompactPreview = (assessment: PersonalityAssessment) => {
    switch (assessment.assessment_id) {
      case "big-five": {
        const bigFiveResults = assessment.results as BigFiveResultsType
        const topDimensions = Object.entries(
          bigFiveResults.dimension_scores || {}
        )
          .sort(([, a], [, b]) => b.score - a.score)
          .slice(0, 3)
        return (
          <div class="space-y-1.5 mt-2">
            <For each={topDimensions}>
              {([, dim]) => (
                <div class="flex items-center gap-2 min-w-0">
                  <span class="text-xs text-muted-foreground w-24 shrink-0 truncate">
                    {compactDimensionName(dim.name)}
                  </span>
                  <div class="flex-1 h-2 bg-secondary/30 rounded-full overflow-hidden min-w-8">
                    <div
                      class="h-full bg-[var(--construction-blue)] rounded-full transition-all duration-500"
                      style={{ width: `${(dim.score / 5) * 100}%` }}
                    />
                  </div>
                  <span class="text-xs text-[var(--construction-blue)] w-8 text-right shrink-0">
                    {dim.score.toFixed(1)}
                  </span>
                </div>
              )}
            </For>
          </div>
        )
      }

      case "mbti": {
        const mbtiResults = assessment.results as MBTIResultsType
        const dimensionDetails = mbtiResults.dimension_details || {}
        const avgStrength =
          Object.values(dimensionDetails).reduce(
            (sum, d) => sum + d.strength,
            0
          ) / Math.max(Object.values(dimensionDetails).length, 1)
        return (
          <div class="flex items-center gap-2 mt-2">
            <Badge
              variant="outline"
              class="bg-[var(--construction-purple-light)] text-[var(--construction-purple)] border border-[var(--construction-purple)]/20 font-bold shadow-sm"
            >
              {mbtiResults.personality_type || "—"}
            </Badge>
            <span class="text-xs text-muted-foreground">
              <T>
                <Var>{Math.round(avgStrength)}</Var>% clarity
              </T>
            </span>
          </div>
        )
      }

      case "disc": {
        const discResults = assessment.results as DISCResultsType
        return (
          <div class="flex flex-wrap gap-1.5 mt-2">
            <Badge
              variant="outline"
              class="bg-[var(--construction-green-light)] text-[var(--construction-green)] border border-[var(--construction-green)]/20 text-xs shadow-sm"
            >
              <Heart class="h-3 w-3 mr-1" />
              {discResults.primary_style?.name || t(msg("Primary"))}
            </Badge>
            <Show when={discResults.secondary_style}>
              <Badge
                variant="outline"
                class="bg-[var(--construction-blue-light)] text-[var(--construction-blue)] border border-[var(--construction-blue)]/20 text-xs shadow-sm"
              >
                {discResults.secondary_style?.name}
              </Badge>
            </Show>
          </div>
        )
      }

      default:
        return null
    }
  }

  // Use Show for reactive conditional rendering (not early return which breaks SolidJS)
  return (
    <Show
      when={selectedAssessment()}
      fallback={
        <>
          <Modal
            id={ModalId.personalityAssessments}
            title={t(msg("Ditto's Personality"))}
            icon={
              <UserCheck class="h-5 w-5 text-[var(--construction-purple)]" />
            }
          >
            <div class="flex flex-col h-full bg-background text-foreground">
              <div class="flex-1 overflow-y-auto p-4 sm:p-6">
                {/* Header with Info Button */}
                <div class="flex items-start justify-between mb-4 sm:mb-6 gap-3">
                  <div class="min-w-0 flex-1">
                    <h2 class="text-xl sm:text-2xl font-bold text-foreground">
                      <T>How Well Does Ditto Know You?</T>
                    </h2>
                    <p class="text-muted-foreground mt-1 text-sm sm:text-base">
                      <T>Based on your conversations and shared experiences</T>
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      setInfoModalReturnFocusTo(event.currentTarget)
                      setShowInfoModal(true)
                    }}
                    class="text-muted-foreground hover:text-foreground shrink-0"
                    aria-label={t(msg("How Ditto learns about you"))}
                  >
                    <Info class="h-4 w-4 sm:h-5 sm:w-5" />
                  </Button>
                </div>

                {/* Syncing indicator - can appear alongside other states */}
                <Show when={isSyncing()}>
                  <div class="mb-6">
                    <Card class="border-border bg-[var(--construction-purple-light)] shadow-surface ring-1 ring-[var(--construction-purple)]/10">
                      <CardContent class="p-6">
                        <div class="flex items-center gap-4">
                          <div class="relative">
                            <Spinner size="lg" />
                            <Brain class="absolute inset-0 m-auto h-6 w-6 text-primary" />
                          </div>
                          <div class="flex-1">
                            <h3 class="font-semibold text-lg text-foreground mb-1">
                              <T>Ditto is Getting to Know You Better</T>
                            </h3>
                            <p class="text-[var(--construction-purple)] font-medium">
                              {syncStatus() ||
                                t(
                                  msg(
                                    "Analyzing your conversations and shared experiences..."
                                  )
                                )}
                            </p>
                            <p class="text-sm text-muted-foreground mt-2">
                              <T>
                                This typically takes 3-5 minutes. Feel free to
                                close the app and check back later - Ditto keeps
                                learning in the background!
                              </T>
                            </p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </Show>

                {/* Main content states - mutually exclusive */}
                <Switch>
                  {/* Loading state */}
                  <Match when={isLoading()}>
                    <div class="flex items-center justify-center h-64">
                      <div class="flex flex-col items-center gap-4">
                        <div class="relative">
                          <Spinner size="xl" />
                          <Sparkles class="absolute inset-0 m-auto h-6 w-6 text-primary" />
                        </div>
                        <p class="text-muted-foreground font-medium">
                          <T>Loading Ditto&apos;s understanding of you...</T>
                        </p>
                      </div>
                    </div>
                  </Match>

                  {/* Error state */}
                  <Match
                    when={
                      personalityAssessments.error &&
                      personalityAssessments.assessments.length === 0
                    }
                  >
                    <ErrorState
                      class="h-64"
                      iconBgClass="bg-red-100 dark:bg-red-900/20"
                      icon={
                        <AlertCircle class="h-8 w-8 text-[var(--construction-red)]" />
                      }
                      title={t(msg("Couldn't load personality insights"))}
                      message={
                        personalityAssessments.error ||
                        t(msg("An unknown error occurred"))
                      }
                      onRetry={handleRefresh}
                      retryLabel={t(msg("Try Again"))}
                    />
                  </Match>

                  {/* Empty state - no assessments and not syncing */}
                  <Match
                    when={
                      personalityAssessments.assessments.length === 0 &&
                      !isSyncing()
                    }
                  >
                    <div class="text-center max-w-lg mx-auto">
                      <div class="mb-8">
                        <div class="w-24 h-24 bg-[var(--construction-purple)] rounded-full flex items-center justify-center mx-auto mb-6 shadow-surface">
                          <Brain class="h-12 w-12 text-primary-foreground" />
                        </div>
                        <h3 class="text-2xl font-bold text-foreground mb-2">
                          <T>Help Ditto Understand You Better</T>
                        </h3>
                        <p class="text-muted-foreground mb-8">
                          <T>
                            The more you share about yourself, the better Ditto
                            can understand your personality and provide
                            personalized insights
                          </T>
                        </p>
                      </div>

                      {/* Requirements Card */}
                      <Card class="border-border shadow-lg mb-6">
                        <CardContent class="p-6">
                          <div class="flex items-center gap-3 mb-4">
                            <div class="p-2 rounded-lg bg-[var(--construction-blue-alpha)]">
                              <MessageSquare class="h-5 w-5 text-[var(--construction-blue)]" />
                            </div>
                            <h4 class="font-semibold text-foreground">
                              <T>Building Your Connection with Ditto</T>
                            </h4>
                          </div>

                          <div class="space-y-3">
                            <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                              <span class="text-foreground">
                                <T>Conversations shared</T>
                              </span>
                              <div class="flex items-center gap-2">
                                <Badge
                                  variant={
                                    hasEnoughMessages()
                                      ? "default"
                                      : "secondary"
                                  }
                                  class={
                                    hasEnoughMessages()
                                      ? "bg-[var(--construction-green-alpha)] text-[var(--construction-green)]"
                                      : ""
                                  }
                                >
                                  {messageCount} / 30
                                </Badge>
                                <Show when={hasEnoughMessages()}>
                                  <CheckCircle class="h-4 w-4 text-[var(--construction-green)]" />
                                </Show>
                              </div>
                            </div>

                            <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                              <span class="text-foreground">
                                <T>Update frequency</T>
                              </span>
                              <Badge variant="outline" class="border-border">
                                <Clock class="h-3 w-3 mr-1" />
                                <T>Once per day</T>
                              </Badge>
                            </div>

                            <Show when={lastSyncStatus()?.lastSyncTime}>
                              <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                                <span class="text-foreground">
                                  <T>Last understanding update</T>
                                </span>
                                <span class="text-sm text-muted-foreground">
                                  {formatShortDateTime(
                                    lastSyncStatus()!.lastSyncTime
                                  )}
                                </span>
                              </div>
                            </Show>
                          </div>

                          <Show when={!hasEnoughMessages()}>
                            <div class="mt-4 p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-lg">
                              <div class="flex items-center gap-2 mb-2">
                                <AlertCircle class="h-5 w-5 text-amber-600 dark:text-amber-400" />
                                <span class="font-medium text-amber-800 dark:text-amber-200">
                                  <T>
                                    Share <Var>{30 - messageCount}</Var> more
                                    conversations
                                  </T>
                                </span>
                              </div>
                              <p class="text-sm text-amber-700 dark:text-amber-300">
                                <T>
                                  Keep talking with Ditto about your life,
                                  goals, thoughts, and experiences. The more you
                                  share, the better they understand you!
                                </T>
                              </p>
                            </div>
                          </Show>

                          <Show
                            when={
                              lastSyncStatus() && !lastSyncStatus()!.canSync
                            }
                          >
                            <div class="mt-4 p-4 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-700 rounded-lg">
                              <div class="flex items-center gap-2 mb-2">
                                <Timer class="h-5 w-5 text-orange-600 dark:text-orange-400" />
                                <span class="font-medium text-orange-800 dark:text-orange-200">
                                  <T>
                                    Next update available in{" "}
                                    <Var>
                                      {lastSyncStatus()!.hoursUntilNextSync.toFixed(
                                        1
                                      )}
                                    </Var>{" "}
                                    hours
                                  </T>
                                </span>
                              </div>
                              <p class="text-sm text-orange-700 dark:text-orange-300">
                                <T>
                                  Ditto can update their understanding once per
                                  day. Come back later for fresh insights!
                                </T>
                              </p>
                            </div>
                          </Show>
                        </CardContent>
                      </Card>

                      {/* Update Button */}
                      <Button
                        onClick={handleStartAssessment}
                        disabled={!canSync()}
                        size="lg"
                        class={cn(
                          "w-full h-14 text-lg font-semibold shadow-lg transition-all duration-200",
                          canSync()
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground cursor-not-allowed"
                        )}
                      >
                        <Sparkles class="h-5 w-5 mr-2" />
                        <T>Update Ditto&apos;s Understanding</T>
                      </Button>
                    </div>
                  </Match>

                  {/* Success state - has assessments */}
                  <Match when={personalityAssessments.assessments.length > 0}>
                    <div class="space-y-6">
                      {/* Update Button for existing users */}
                      <Show when={hasEnoughMessages()}>
                        <Card class="border-2 border-dashed border-border bg-muted hover:shadow-lg transition-shadow">
                          <CardContent class="p-4 sm:p-6">
                            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                              <div class="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                <div class="p-2 sm:p-3 rounded-xl bg-primary shadow-lg shrink-0">
                                  <Sparkles class="h-5 w-5 sm:h-6 sm:w-6 text-primary-foreground" />
                                </div>
                                <div class="min-w-0 flex-1">
                                  <h3 class="font-semibold text-base sm:text-lg text-foreground">
                                    <T>Update Ditto&apos;s Understanding</T>
                                  </h3>
                                  <div class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 text-xs sm:text-sm text-muted-foreground">
                                    <span>
                                      <T>
                                        Refresh insights based on recent
                                        conversations
                                      </T>
                                    </span>
                                    <Show when={lastSyncStatus()?.lastSyncTime}>
                                      <span class="text-xs">
                                        <T>
                                          Last update:{" "}
                                          <Var>
                                            {formatShortDateTime(
                                              lastSyncStatus()!.lastSyncTime
                                            )}
                                          </Var>
                                        </T>
                                      </span>
                                    </Show>
                                  </div>
                                </div>
                              </div>
                              <div class="flex flex-col items-end gap-2 shrink-0">
                                <Show
                                  when={
                                    lastSyncStatus() &&
                                    !lastSyncStatus()!.canSync
                                  }
                                >
                                  <Badge
                                    variant="outline"
                                    class="text-primary border-primary/40 text-xs"
                                  >
                                    <Timer class="h-3 w-3 mr-1" />
                                    <T>
                                      <Var>
                                        {lastSyncStatus()!.hoursUntilNextSync.toFixed(
                                          1
                                        )}
                                      </Var>
                                      h remaining
                                    </T>
                                  </Badge>
                                </Show>
                                <Button
                                  onClick={handleStartAssessment}
                                  disabled={!canSync()}
                                  size="sm"
                                  class={cn(
                                    "shadow-lg transition-all duration-200",
                                    canSync()
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-muted text-muted-foreground cursor-not-allowed"
                                  )}
                                >
                                  <Show
                                    when={isSyncing()}
                                    fallback={
                                      <>
                                        <Zap class="h-4 w-4 mr-2" />
                                        <T>Update Now</T>
                                      </>
                                    }
                                  >
                                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                                    <T>Updating...</T>
                                  </Show>
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      </Show>

                      {/* Personality Insight Cards */}
                      <div class="grid gap-4">
                        <For each={sortedAssessments()}>
                          {(assessment, index) => (
                            <Card class="border-0 shadow-surface bg-card pt-0 min-w-0 overflow-hidden ring-1 ring-border transition-all duration-200">
                              <div
                                class={cn(
                                  "h-2 w-full bg-linear-to-r",
                                  getAssessmentGradient(
                                    assessment.assessment_id
                                  )
                                )}
                              />
                              {/* Collapsible Header - clickable to toggle */}
                              <Button
                                type="button"
                                variant="ghost"
                                class="w-full text-left p-0 h-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded-b-lg"
                                onClick={() => toggleCard(index())}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault()
                                    toggleCard(index())
                                  }
                                }}
                                aria-expanded={
                                  expandedCards[index()] ? "true" : "false"
                                }
                                aria-controls={`card-content-${index()}`}
                              >
                                <div class="flex items-start gap-2 sm:gap-3 p-3 sm:p-4 hover:bg-muted/10 transition-colors">
                                  <div
                                    class={cn(
                                      "p-2.5 rounded-xl text-primary-foreground shadow-sm shrink-0 mt-0.5",
                                      "bg-[var(--construction-purple)]", // Solid purple for MBTI, etc.
                                      assessment.assessment_id === "big-five" &&
                                        "bg-[var(--construction-blue)]",
                                      assessment.assessment_id === "disc" &&
                                        "bg-[var(--construction-green)]"
                                    )}
                                  >
                                    {getInsightIcon(assessment.assessment_id)}
                                  </div>
                                  <div class="flex-1 min-w-0">
                                    <div class="flex items-center justify-between gap-2">
                                      <div class="min-w-0 flex-1">
                                        <h3 class="text-base sm:text-lg font-bold text-foreground truncate">
                                          {getFriendlyAssessmentName(
                                            assessment.assessment_id
                                          )}
                                        </h3>
                                        <p class="text-muted-foreground mt-0.5 text-xs sm:text-sm truncate">
                                          {getFriendlyDescription(
                                            assessment.assessment_id
                                          )}
                                        </p>
                                      </div>
                                      <div
                                        class={cn(
                                          "p-1 rounded-full transition-transform duration-200 shrink-0",
                                          expandedCards[index()]
                                            ? "rotate-180"
                                            : ""
                                        )}
                                      >
                                        <ChevronDown class="h-5 w-5 text-muted-foreground" />
                                      </div>
                                    </div>
                                    {/* Compact preview stats - visible when collapsed */}
                                    <Show when={!expandedCards[index()]}>
                                      {renderCompactPreview(assessment)}
                                    </Show>
                                  </div>
                                </div>
                              </Button>

                              {/* Collapsible Content */}
                              <div
                                id={`card-content-${index()}`}
                                class={cn(
                                  "grid transition-all duration-300 ease-in-out",
                                  expandedCards[index()]
                                    ? "grid-rows-[1fr] opacity-100"
                                    : "grid-rows-[0fr] opacity-0"
                                )}
                              >
                                <div class="overflow-hidden">
                                  <CardContent class="pt-0 space-y-3 sm:space-y-4 px-4 sm:px-6 pb-4 sm:pb-6">
                                    {/* Key Results Preview */}
                                    <div class="bg-muted/10 rounded-lg p-3 sm:p-4">
                                      {renderInlineResults(assessment)}
                                    </div>

                                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                                      <div class="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 text-sm text-muted-foreground">
                                        <div class="flex items-center gap-2 px-3 py-1.5 bg-secondary/30 rounded-lg border border-border/50 w-fit">
                                          <div class="text-center">
                                            <div class="text-lg font-bold text-[var(--construction-blue)]">
                                              {
                                                getUniqueMetric(assessment)
                                                  .value
                                              }
                                            </div>
                                            <div class="text-xs text-[var(--construction-blue)] font-medium">
                                              {
                                                getUniqueMetric(assessment)
                                                  .label
                                              }
                                            </div>
                                          </div>
                                        </div>
                                        <div class="flex items-center gap-1">
                                          <Sparkles class="h-4 w-4 text-[var(--construction-purple)] shrink-0" />
                                          <span class="text-xs sm:text-sm">
                                            <T>
                                              Discovered{" "}
                                              <Var>
                                                {formatDateTime(
                                                  assessment.completed_at
                                                )}
                                              </Var>
                                            </T>
                                          </span>
                                        </div>
                                      </div>
                                      <Button
                                        variant="default"
                                        size="sm"
                                        class="shrink-0 self-start sm:self-center"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          track("personality", {
                                            action: "view_details",
                                            context: assessment.name,
                                          })
                                          setSelectedAssessment(
                                            snapshot(assessment)
                                          )
                                        }}
                                      >
                                        <T>View Full Details</T>
                                        <ChevronRight class="h-4 w-4 ml-1" />
                                      </Button>
                                    </div>
                                  </CardContent>
                                </div>
                              </div>
                            </Card>
                          )}
                        </For>
                      </div>
                    </div>
                  </Match>
                </Switch>
              </div>
            </div>
          </Modal>

          <PersonalityInfoDialog
            isOpen={showInfoModal()}
            onClose={() => setShowInfoModal(false)}
            returnFocusTo={infoModalReturnFocusTo()}
          />
        </>
      }
    >
      {/* Detail view when an assessment is selected - uses callback form for typed accessor */}
      {(assessment) => (
        <Modal
          id={ModalId.personalityAssessments}
          title={getFriendlyAssessmentName(assessment().assessment_id)}
          icon={<UserCheck class="h-5 w-5 text-[var(--construction-purple)]" />}
        >
          {renderAssessmentResults(assessment())}
        </Modal>
      )}
    </Show>
  )
}
