/**
 * PersonalitySidebarContent - Personality content for the right-hand sidebar.
 * Renders the same content as PersonalityAssessmentOverlay but without the modal wrapper.
 */
import {
  AlertCircle,
  Brain,
  ChevronRight,
  Coffee,
  Heart,
  Info,
  X as LucideX,
  MessageSquare,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import { triggerPersonalityAssessment } from "@/api/personalitySync"
import BigFiveResults from "@/components/modals/PersonalityAssessments/components/BigFiveResults"
import DISCResults from "@/components/modals/PersonalityAssessments/components/DISCResults"
import MBTIResults from "@/components/modals/PersonalityAssessments/components/MBTIResults"
import { usePersonalityAssessments } from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import {
  BigFiveResults as BigFiveResultsType,
  DISCResults as DISCResultsType,
  MBTIResults as MBTIResultsType,
  PersonalityAssessment,
} from "@/components/modals/PersonalityAssessments/types/assessmentTypes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import Spinner from "@/components/ui/Spinner"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import {
  usePersonalityJobStatus,
  usePersonalityLastSync,
} from "@/hooks/usePersonalitySyncStatus"
import { formatShortDateTime } from "@/lib/time"
import { cn } from "@/lib/utils"

interface LastSyncStatus {
  canSync: boolean
  lastSyncTime: string | null
  hoursUntilNextSync: number
  isProcessing?: boolean
  status?: string | null
}

// Assessment type config - keys match assessment_id values
const ASSESSMENT_CONFIG: Record<
  string,
  {
    label: string
    subtitle: string
    gradient: string
    bgColor: string
    iconBg: string
    textColor: string
  }
> = {
  "big-five": {
    label: "Big Five",
    subtitle: "Core personality traits",
    gradient: "from-blue-500 to-cyan-500",
    bgColor: "bg-blue-950/40",
    iconBg: "bg-blue-500/20",
    textColor: "text-blue-400",
  },
  disc: {
    label: "DISC",
    subtitle: "Communication style",
    gradient: "from-emerald-500 to-teal-500",
    bgColor: "bg-emerald-950/40",
    iconBg: "bg-emerald-500/20",
    textColor: "text-emerald-400",
  },
  mbti: {
    label: "MBTI",
    subtitle: "Personality type",
    gradient: "from-purple-500 to-pink-500",
    bgColor: "bg-purple-950/40",
    iconBg: "bg-purple-500/20",
    textColor: "text-purple-400",
  },
}

// Get icon component for assessment type
const getAssessmentIcon = (assessmentId: string) => {
  switch (assessmentId) {
    case "big-five":
      return TrendingUp
    case "disc":
      return Users
    case "mbti":
      return Brain
    default:
      return Sparkles
  }
}

/** Short dimension names that fit on narrow/mobile screens */
const compactDimensionName = (name: string): string => {
  switch (name.toLowerCase()) {
    case "conscientiousness":
      return "Conscientious"
    case "openness to experience":
    case "openness":
      return "Openness"
    case "agreeableness":
      return "Agreeable"
    case "extraversion":
      return "Extraversion"
    case "neuroticism":
      return "Neuroticism"
    default:
      return name
  }
}

export default function PersonalitySidebarContent() {
  const { user } = useAuth()
  const memoryCount = useMemoryCount()
  // Don't destructure - preserve reactivity by accessing through the object
  const personalityQuery = usePersonalityAssessments()
  const jobStatusQuery = usePersonalityJobStatus()
  const lastSyncQuery = usePersonalityLastSync()
  const [selectedAssessment, setSelectedAssessment] =
    createSignal<PersonalityAssessment | null>(null)
  const [showInfoModal, setShowInfoModal] = createSignal(false)
  const [lastHandledJobState, setLastHandledJobState] = createSignal<
    string | null
  >(null)

  // Derive sync state from API data
  const isSyncing = createMemo(() => {
    if (jobStatusQuery.isLoading) return false
    return (
      jobStatusQuery.data?.status.status === "processing" ||
      jobStatusQuery.data?.status.status === "pending"
    )
  })
  const syncStatus = createMemo(() => {
    if (jobStatusQuery.isLoading) return null
    return jobStatusQuery.data?.status.errorMessage || null
  })

  // Combine rate limit data with job status for full sync status
  const lastSyncStatus = createMemo((): LastSyncStatus | null => {
    if (lastSyncQuery.isLoading || jobStatusQuery.isLoading) return null
    const lastSyncData = lastSyncQuery.data?.rateLimit
    const jobStatusData = jobStatusQuery.data
    const jobStatus = jobStatusData?.status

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

  const hasEnoughMessages = createMemo(() => memoryCount.count >= 30)
  const isLoading = createMemo(
    () =>
      personalityQuery.loading || memoryCount.loading || lastSyncQuery.isLoading
  )

  // Handle sync completion
  createEffect(() => {
    if (jobStatusQuery.isLoading) return
    const jobData = jobStatusQuery.data?.status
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
      personalityQuery.refetch()
    } else if (jobData.status === "error") {
      setLastHandledJobState(jobStateKey)
      toast.error(
        jobData.errorMessage || "Ditto couldn't update their understanding"
      )
    } else {
      setLastHandledJobState(null)
    }
  })

  const handleRefresh = () => {
    personalityQuery.refetch()
    toast.success("Refreshed Ditto's personality understanding")
  }

  const handleStartAssessment = async () => {
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error("Please log in to update Ditto's understanding")
      return
    }

    if (!hasEnoughMessages()) {
      toast.error("Send at least 30 messages before updating personality")
      return
    }

    try {
      await triggerPersonalityAssessment()
      toast.success("Starting personality analysis...")
      jobStatusQuery.refetch()
    } catch {
      toast.error("Failed to start personality analysis")
    }
  }

  // Render selected assessment detail - uses the same result components as mobile
  const renderAssessmentDetail = (assessment: PersonalityAssessment) => {
    const handleBack = () => setSelectedAssessment(null)

    return (
      <Switch>
        <Match when={assessment.assessment_id === "big-five"}>
          <BigFiveResults
            results={assessment.results as BigFiveResultsType}
            answers={assessment.answers}
            onBack={handleBack}
          />
        </Match>
        <Match when={assessment.assessment_id === "disc"}>
          <DISCResults
            results={assessment.results as DISCResultsType}
            answers={assessment.answers}
            onBack={handleBack}
          />
        </Match>
        <Match when={assessment.assessment_id === "mbti"}>
          <MBTIResults
            results={assessment.results as MBTIResultsType}
            answers={assessment.answers}
            onBack={handleBack}
          />
        </Match>
      </Switch>
    )
  }

  return (
    <>
      {/* Info Modal - rendered via Portal to escape stacking context */}
      <Show when={showInfoModal()}>
        <Portal>
          <div class="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 backdrop-blur-sm">
            <div class="bg-background border border-border rounded-lg shadow-xl max-w-md mx-4 max-h-[90vh] overflow-y-auto">
              <div class="flex items-center justify-between p-4 border-b border-border sticky top-0 bg-background z-10">
                <h2 class="text-lg font-semibold text-foreground">
                  How Ditto Learns About You
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowInfoModal(false)}
                  class="text-muted-foreground hover:text-foreground"
                >
                  <LucideX class="h-4 w-4" />
                </Button>
              </div>

              <div class="p-6 space-y-6">
                <div class="text-center">
                  <div class="w-16 h-16 bg-linear-to-r from-purple-500 to-pink-500 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Heart class="h-8 w-8 text-white" />
                  </div>
                  <h3 class="text-xl font-bold text-foreground mb-2">
                    Building a Meaningful Friendship with Ditto
                  </h3>
                  <p class="text-muted-foreground">
                    The more you share, the better Ditto understands who you are
                  </p>
                </div>

                <div class="space-y-4">
                  <Card class="border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20">
                    <CardContent class="p-4">
                      <div class="flex items-start gap-3">
                        <div class="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/50">
                          <MessageSquare class="h-5 w-5 text-blue-600 dark:text-blue-400" />
                        </div>
                        <div>
                          <h4 class="font-semibold text-blue-900 dark:text-blue-100 mb-1">
                            Share Your Daily Life
                          </h4>
                          <p class="text-sm text-blue-700 dark:text-blue-300">
                            Tell Ditto about your day, challenges, wins,
                            thoughts, and feelings. The more authentic
                            conversations you have, the better they understand
                            you.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card class="border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20">
                    <CardContent class="p-4">
                      <div class="flex items-start gap-3">
                        <div class="p-2 rounded-lg bg-purple-100 dark:bg-purple-900/50">
                          <Users class="h-5 w-5 text-purple-600 dark:text-purple-400" />
                        </div>
                        <div>
                          <h4 class="font-semibold text-purple-900 dark:text-purple-100 mb-1">
                            Talk About Relationships
                          </h4>
                          <p class="text-sm text-purple-700 dark:text-purple-300">
                            Share stories about friends, family, colleagues, and
                            meaningful connections. How you relate to others
                            reveals a lot about your personality.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card class="border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20">
                    <CardContent class="p-4">
                      <div class="flex items-start gap-3">
                        <div class="p-2 rounded-lg bg-green-100 dark:bg-green-900/50">
                          <Target class="h-5 w-5 text-green-600 dark:text-green-400" />
                        </div>
                        <div>
                          <h4 class="font-semibold text-green-900 dark:text-green-100 mb-1">
                            Share Goals & Aspirations
                          </h4>
                          <p class="text-sm text-green-700 dark:text-green-300">
                            Discuss your dreams, goals, what motivates you, and
                            what you&apos;re working toward. Your ambitions
                            shape who you are.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card class="border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20">
                    <CardContent class="p-4">
                      <div class="flex items-start gap-3">
                        <div class="p-2 rounded-lg bg-orange-100 dark:bg-orange-900/50">
                          <Coffee class="h-5 w-5 text-orange-600 dark:text-orange-400" />
                        </div>
                        <div>
                          <h4 class="font-semibold text-orange-900 dark:text-orange-100 mb-1">
                            Be Naturally Yourself
                          </h4>
                          <p class="text-sm text-orange-700 dark:text-orange-300">
                            Don&apos;t try to impress or perform. Just be
                            genuine in your conversations. Ditto learns best
                            when you&apos;re being authentically you.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <div class="bg-linear-to-r from-purple-500/10 to-pink-500/10 rounded-lg p-4 border border-purple-200 dark:border-purple-800">
                  <div class="flex items-center gap-2 mb-2">
                    <Sparkles class="h-5 w-5 text-purple-600 dark:text-purple-400" />
                    <span class="font-semibold text-purple-900 dark:text-purple-100">
                      Pro Tip
                    </span>
                  </div>
                  <p class="text-sm text-purple-700 dark:text-purple-300">
                    Think of Ditto as a close friend you&apos;re meeting for
                    coffee. Share the good, the challenging, and everything in
                    between. The richer your conversations, the deeper their
                    understanding.
                  </p>
                </div>

                <Button
                  onClick={() => setShowInfoModal(false)}
                  class="w-full bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white"
                >
                  Got it!
                </Button>
              </div>
            </div>
          </div>
        </Portal>
      </Show>

      <Show
        when={!selectedAssessment()}
        fallback={renderAssessmentDetail(selectedAssessment()!)}
      >
        <div class="flex flex-col h-full bg-background text-foreground">
          <div class="flex-1 overflow-y-auto p-4">
            {/* Header with Info Button */}
            <div class="flex items-start justify-between mb-4 gap-3">
              <div class="min-w-0 flex-1">
                <h2 class="text-lg font-bold text-foreground">
                  How Well Does Ditto Know You?
                </h2>
                <p class="text-muted-foreground text-sm">
                  Based on your conversations and shared experiences
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowInfoModal(true)}
                class="text-muted-foreground hover:text-foreground shrink-0"
                aria-label="How Ditto learns about you"
              >
                <Info class="h-4 w-4" />
              </Button>
            </div>

            {/* Syncing indicator */}
            <Show when={isSyncing()}>
              <div class="mb-4">
                <Card class="border-border bg-linear-to-r from-purple-500/10 to-pink-500/10">
                  <CardContent class="p-4">
                    <div class="flex items-center gap-3">
                      <div class="relative">
                        <Spinner size="md" />
                        <Brain class="absolute inset-0 m-auto h-4 w-4 text-primary" />
                      </div>
                      <div class="flex-1 min-w-0">
                        <h3 class="font-medium text-sm text-foreground">
                          Analyzing...
                        </h3>
                        <p class="text-xs text-muted-foreground truncate">
                          {syncStatus() || "Learning from your conversations"}
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </Show>

            {/* Main content states */}
            <Switch
              fallback={
                <div class="text-center py-8">
                  <div class="w-16 h-16 bg-linear-to-r from-purple-500 to-pink-500 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Brain class="h-8 w-8 text-white" />
                  </div>
                  <h3 class="font-bold text-foreground mb-2">
                    Help Ditto Know You
                  </h3>
                  <p class="text-muted-foreground text-sm mb-4">
                    {hasEnoughMessages()
                      ? "Start your first personality analysis"
                      : `Send ${30 - memoryCount.count} more messages to unlock`}
                  </p>
                  <Show when={hasEnoughMessages()}>
                    <Button
                      onClick={handleStartAssessment}
                      disabled={!lastSyncStatus()?.canSync}
                      class="bg-linear-to-r from-purple-500 to-pink-500 text-white"
                    >
                      <Sparkles class="h-4 w-4 mr-2" />
                      Start Analysis
                    </Button>
                  </Show>
                </div>
              }
            >
              {/* Loading state */}
              <Match when={isLoading()}>
                <div class="widescreen-sidebar-loading">
                  <Spinner size="lg" />
                  <div class="text-muted-foreground mt-4">
                    Loading personality...
                  </div>
                </div>
              </Match>

              {/* Error state */}
              <Match when={personalityQuery.error}>
                <ErrorState
                  class="h-48"
                  iconBgClass="bg-red-100 dark:bg-red-900/20"
                  icon={<AlertCircle class="h-6 w-6 text-red-500" />}
                  title="Couldn't load insights"
                  message={personalityQuery.error || "An error occurred"}
                  onRetry={handleRefresh}
                  retryLabel="Retry"
                />
              </Match>

              {/* Assessments list */}
              <Match when={personalityQuery.assessments.length > 0}>
                <div class="space-y-3">
                  {/* Last sync info */}
                  <Show when={lastSyncStatus()?.lastSyncTime}>
                    <div class="text-xs text-muted-foreground mb-2">
                      Last updated:{" "}
                      {formatShortDateTime(lastSyncStatus()!.lastSyncTime!)}
                    </div>
                  </Show>

                  {/* Assessment cards */}
                  <For each={personalityQuery.assessments}>
                    {(assessment) => {
                      const config = ASSESSMENT_CONFIG[assessment.assessment_id]
                      const IconComponent = getAssessmentIcon(
                        assessment.assessment_id
                      )

                      return (
                        <Card
                          class={cn(
                            "border-0 cursor-pointer transition-all hover:scale-[1.02] hover:shadow-lg overflow-hidden",
                            config?.bgColor
                          )}
                          onClick={() => setSelectedAssessment(assessment)}
                        >
                          {/* Gradient accent bar */}
                          <div
                            class={cn(
                              "h-1 w-full bg-linear-to-r",
                              config?.gradient
                            )}
                          />
                          <CardContent class="p-4">
                            <div class="flex items-start gap-3">
                              {/* Icon */}
                              <div
                                class={cn(
                                  "p-2 rounded-lg shrink-0",
                                  config?.iconBg
                                )}
                              >
                                <IconComponent
                                  class={cn("h-5 w-5", config?.textColor)}
                                />
                              </div>

                              {/* Content */}
                              <div class="flex-1 min-w-0">
                                <div class="flex items-center justify-between mb-2">
                                  <div>
                                    <div class="font-semibold text-sm text-foreground">
                                      {config?.label || assessment.name}
                                    </div>
                                    <div class="text-xs text-muted-foreground">
                                      {config?.subtitle}
                                    </div>
                                  </div>
                                  <ChevronRight class="h-4 w-4 text-muted-foreground shrink-0" />
                                </div>

                                {/* Big Five Stats */}
                                <Show
                                  when={assessment.assessment_id === "big-five"}
                                >
                                  {(() => {
                                    const results =
                                      assessment.results as BigFiveResultsType
                                    const scores = Object.entries(
                                      results.dimension_scores || {}
                                    )
                                      .sort(([, a], [, b]) => b.score - a.score)
                                      .slice(0, 3)
                                    return (
                                      <div class="space-y-1.5">
                                        <For each={scores}>
                                          {([, dim]) => (
                                            <div class="flex items-center gap-2 min-w-0">
                                              <span class="text-xs text-muted-foreground w-24 shrink-0 truncate">
                                                {compactDimensionName(dim.name)}
                                              </span>
                                              <div class="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden min-w-8">
                                                <div
                                                  class="h-full bg-linear-to-r from-blue-400 to-cyan-400 rounded-full"
                                                  style={{
                                                    width: `${(dim.score / 5) * 100}%`,
                                                  }}
                                                />
                                              </div>
                                              <span class="text-xs text-blue-400 w-8 text-right shrink-0">
                                                {dim.score.toFixed(1)}
                                              </span>
                                            </div>
                                          )}
                                        </For>
                                      </div>
                                    )
                                  })()}
                                </Show>

                                {/* DISC Stats */}
                                <Show
                                  when={assessment.assessment_id === "disc"}
                                >
                                  {(() => {
                                    const results =
                                      assessment.results as DISCResultsType
                                    return (
                                      <div class="flex flex-wrap gap-1.5">
                                        <Badge
                                          variant="secondary"
                                          class="bg-emerald-500/20 text-emerald-300 border-0 text-xs"
                                        >
                                          <Heart class="h-3 w-3 mr-1" />
                                          {results.primary_style?.name ||
                                            "Primary"}
                                        </Badge>
                                        <Show when={results.secondary_style}>
                                          <Badge
                                            variant="secondary"
                                            class="bg-teal-500/20 text-teal-300 border-0 text-xs"
                                          >
                                            {results.secondary_style?.name}
                                          </Badge>
                                        </Show>
                                      </div>
                                    )
                                  })()}
                                </Show>

                                {/* MBTI Stats */}
                                <Show
                                  when={assessment.assessment_id === "mbti"}
                                >
                                  {(() => {
                                    const results =
                                      assessment.results as MBTIResultsType
                                    const dimensionDetails =
                                      results.dimension_details || {}
                                    const avgStrength =
                                      Object.values(dimensionDetails).reduce(
                                        (sum, d) => sum + d.strength,
                                        0
                                      ) /
                                      Math.max(
                                        Object.values(dimensionDetails).length,
                                        1
                                      )
                                    return (
                                      <div class="flex items-center gap-2">
                                        <Badge
                                          variant="secondary"
                                          class="bg-purple-500/30 text-purple-200 border-0 font-bold"
                                        >
                                          {results.personality_type || "—"}
                                        </Badge>
                                        <span class="text-xs text-muted-foreground">
                                          {Math.round(avgStrength)}% clarity
                                        </span>
                                      </div>
                                    )
                                  })()}
                                </Show>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      )
                    }}
                  </For>

                  {/* Update button */}
                  <Show when={hasEnoughMessages() && !isSyncing()}>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleStartAssessment}
                      disabled={!lastSyncStatus()?.canSync}
                      class="w-full mt-4"
                    >
                      <Sparkles class="h-4 w-4 mr-2" />
                      {lastSyncStatus()?.canSync
                        ? "Update Analysis"
                        : `Available in ${lastSyncStatus()?.hoursUntilNextSync}h`}
                    </Button>
                  </Show>
                </div>
              </Match>
            </Switch>
          </div>
        </div>
      </Show>
    </>
  )
}
