/**
 * PersonalitySidebarContent - Personality content for the right-hand sidebar.
 * Renders the same content as PersonalityAssessmentOverlay but without the modal wrapper.
 */
import {
  AlertCircle,
  Brain,
  ChevronRight,
  Clock,
  Heart,
  Info,
  Sparkles,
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
import { toast } from "sonner-solid"
import { triggerPersonalityAssessment } from "@/api/personalitySync"
import PersonalityInfoDialog from "@/components/PersonalityInfoDialog"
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
    gradient: "from-[var(--construction-red)] to-[var(--construction-red)]",
    bgColor: "bg-card", // Solid light paper sheet
    iconBg: "bg-[var(--construction-red)]",
    textColor: "text-primary-foreground",
  },
  disc: {
    label: "DISC",
    subtitle: "Communication style",
    gradient: "from-[var(--construction-green)] to-[var(--construction-green)]",
    bgColor: "bg-card",
    iconBg: "bg-[var(--construction-green)]",
    textColor: "text-primary-foreground",
  },
  mbti: {
    label: "MBTI",
    subtitle: "Personality type",
    gradient:
      "from-[var(--construction-purple)] to-[var(--construction-purple)]",
    bgColor: "bg-card",
    iconBg: "bg-[var(--construction-purple)]",
    textColor: "text-primary-foreground",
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

const formatSidebarLastUpdated = (
  dateString: string | null,
  fallback = "Never"
): string => {
  if (!dateString) return fallback

  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return fallback

  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "numeric",
  }

  if (date.getFullYear() !== new Date().getFullYear()) {
    options.year = "numeric"
  }

  return new Intl.DateTimeFormat("en-US", options).format(date)
}

const formatHoursUntilNextSync = (hours: number | null | undefined): string => {
  if (typeof hours !== "number" || !Number.isFinite(hours)) return "24h"
  if (hours <= 0) return "soon"

  return `${Math.max(1, Math.round(hours))}h`
}

const formatDeltaValue = (value: number): string => {
  const sign = value > 0 ? "+" : ""
  return `${sign}${value.toFixed(1)}`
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
  const [infoModalReturnFocusTo, setInfoModalReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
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
  const latestAssessment = createMemo(() => personalityQuery.assessments[0])
  const historyWithDeltas = createMemo(() =>
    personalityQuery.history.filter((entry) => entry.delta)
  )
  const selectedOrLatestAssessment = createMemo(
    () => selectedAssessment() ?? latestAssessment()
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
    return (
      <Switch>
        <Match when={assessment.assessment_id === "big-five"}>
          <BigFiveResults
            results={assessment.results as BigFiveResultsType}
            answers={assessment.answers}
            embedded
          />
        </Match>
        <Match when={assessment.assessment_id === "disc"}>
          <DISCResults
            results={assessment.results as DISCResultsType}
            answers={assessment.answers}
            embedded
          />
        </Match>
        <Match when={assessment.assessment_id === "mbti"}>
          <MBTIResults
            results={assessment.results as MBTIResultsType}
            answers={assessment.answers}
            embedded
          />
        </Match>
      </Switch>
    )
  }

  return (
    <>
      <PersonalityInfoDialog
        isOpen={showInfoModal()}
        onClose={() => setShowInfoModal(false)}
        returnFocusTo={infoModalReturnFocusTo()}
      />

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
              onClick={(event) => {
                setInfoModalReturnFocusTo(event.currentTarget)
                setShowInfoModal(true)
              }}
              class="text-muted-foreground hover:text-foreground shrink-0"
              aria-label="How Ditto learns about you"
            >
              <Info class="h-4 w-4" />
            </Button>
          </div>

          {/* Syncing indicator */}
          <Show when={isSyncing()}>
            <div class="mb-6">
              <Card class="border-0 shadow-paper bg-card ring-1 ring-border overflow-hidden">
                <div class="h-1 w-full bg-[var(--construction-purple)] animate-pulse" />
                <CardContent class="p-4">
                  <div class="flex items-center gap-4">
                    <div class="relative shrink-0">
                      <div class="h-12 w-12 rounded-xl bg-[var(--construction-purple)] flex items-center justify-center text-primary-foreground shadow-sm">
                        <Brain class="h-6 w-6" />
                      </div>
                      <div class="absolute -top-1 -right-1">
                        <Spinner size="xs" />
                      </div>
                    </div>
                    <div class="flex-1 min-w-0">
                      <h3 class="font-bold text-sm text-foreground">
                        Ditto is Learning...
                      </h3>
                      <p class="text-xs text-muted-foreground truncate">
                        {syncStatus() || "Analyzing your recent conversations"}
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
                <div class="w-16 h-16 bg-primary rounded-full flex items-center justify-center mx-auto mb-4">
                  <Brain class="h-8 w-8 text-primary-foreground" />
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
              <div class="space-y-4">
                {/* Last sync info */}
                <Show when={lastSyncStatus()?.lastSyncTime}>
                  <div class="text-xs text-muted-foreground mb-2">
                    Last updated:{" "}
                    {formatSidebarLastUpdated(lastSyncStatus()!.lastSyncTime!)}
                  </div>
                </Show>

                <Card class="border-0 shadow-paper bg-card ring-1 ring-border overflow-hidden">
                  <CardContent class="p-5 space-y-4">
                    <div class="flex items-start justify-between gap-3">
                      <div class="min-w-0">
                        <div class="text-sm font-bold text-foreground">
                          Current Snapshot
                        </div>
                        <p class="text-xs text-muted-foreground">
                          {personalityQuery.assessments.length} assessment
                          {personalityQuery.assessments.length === 1
                            ? ""
                            : "s"}{" "}
                          from recent conversations
                        </p>
                      </div>
                      <Show when={historyWithDeltas().length > 0}>
                        <Badge
                          variant="secondary"
                          class="border-0 bg-secondary text-secondary-foreground shrink-0"
                        >
                          {historyWithDeltas().length} change
                          {historyWithDeltas().length === 1 ? "" : "s"}
                        </Badge>
                      </Show>
                    </div>

                    <Show when={latestAssessment()?.insight_summary}>
                      <p class="text-sm leading-relaxed text-foreground">
                        {latestAssessment()?.insight_summary}
                      </p>
                    </Show>

                    <Show when={historyWithDeltas()[0]?.delta}>
                      <div class="rounded-lg bg-secondary/40 px-3 py-2">
                        <div class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Since last assessment
                        </div>
                        <div class="mt-1 text-sm text-foreground">
                          {historyWithDeltas()[0]!.delta!.summary}
                        </div>
                      </div>
                    </Show>
                  </CardContent>
                </Card>

                <div class="space-y-3">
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
                            "border-0 shadow-paper pt-0 min-w-0 overflow-hidden ring-1 ring-border transition-all duration-200 cursor-pointer hover:-translate-y-0.5 hover:shadow-lg",
                            config?.bgColor,
                            selectedAssessment()?.assessment_id ===
                              assessment.assessment_id && "ring-2 ring-primary"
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
                                  "p-2.5 rounded-xl text-primary-foreground shadow-sm shrink-0 mt-0.5",
                                  config?.iconBg
                                )}
                              >
                                <IconComponent class="h-5 w-5" />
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

                                <Show when={assessment.insight_summary}>
                                  <p class="mb-3 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                    {assessment.insight_summary}
                                  </p>
                                </Show>

                                <Show when={assessment.delta?.changes?.length}>
                                  <div class="mb-3 flex flex-wrap gap-1.5">
                                    <For each={assessment.delta!.changes}>
                                      {(change) => (
                                        <Badge
                                          variant="secondary"
                                          class="border-0 bg-secondary text-secondary-foreground text-[11px]"
                                        >
                                          {change.label}{" "}
                                          {formatDeltaValue(change.delta)}
                                        </Badge>
                                      )}
                                    </For>
                                  </div>
                                </Show>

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
                                      <div class="space-y-2 mt-2">
                                        <For each={scores}>
                                          {([, dim]) => (
                                            <div class="flex items-center gap-2 min-w-0">
                                              <span class="text-xs text-muted-foreground w-24 shrink-0 truncate">
                                                {compactDimensionName(dim.name)}
                                              </span>
                                              <div class="flex-1 h-2 bg-secondary/30 rounded-full overflow-hidden min-w-8">
                                                <div
                                                  class="h-full bg-[var(--construction-red)] rounded-full transition-all duration-500"
                                                  style={{
                                                    width: `${(dim.score / 5) * 100}%`,
                                                  }}
                                                />
                                              </div>
                                              <span class="text-xs text-[var(--construction-red)] w-8 text-right shrink-0">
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
                                          class="bg-[var(--construction-green-light)] text-[var(--construction-green-text)] border-0 text-xs shadow-sm font-medium"
                                        >
                                          <Heart class="h-3 w-3 mr-1" />
                                          {results.primary_style?.name ||
                                            "Primary"}
                                        </Badge>
                                        <Show when={results.secondary_style}>
                                          <Badge
                                            variant="secondary"
                                            class="bg-[var(--construction-green-light)] text-[var(--construction-green-text)] border-0 text-xs shadow-sm font-medium"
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
                                          class="bg-[var(--construction-purple-light)] text-[var(--construction-purple-text)] border-0 font-bold shadow-sm"
                                        >
                                          {results.personality_type || "—"}
                                        </Badge>
                                        <span class="text-xs text-muted-foreground font-medium">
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
                </div>

                <Show when={selectedOrLatestAssessment()}>
                  <section class="mt-5 border-t border-border pt-5">
                    {renderAssessmentDetail(selectedOrLatestAssessment()!)}
                  </section>
                </Show>

                <Show when={personalityQuery.history.length > 0}>
                  <Card class="border-0 shadow-paper bg-card ring-1 ring-border">
                    <CardContent class="p-4">
                      <div class="mb-3 flex items-center gap-2">
                        <Clock class="h-4 w-4 text-muted-foreground" />
                        <div class="text-sm font-bold text-foreground">
                          Past Assessments
                        </div>
                      </div>
                      <div class="space-y-2">
                        <For each={personalityQuery.history.slice(0, 5)}>
                          {(entry) => (
                            <div class="rounded-lg bg-secondary/30 px-3 py-2">
                              <div class="flex items-center justify-between gap-3">
                                <div class="min-w-0">
                                  <div class="text-xs font-semibold text-foreground">
                                    {ASSESSMENT_CONFIG[entry.assessmentId]
                                      ?.label || entry.assessmentId}
                                  </div>
                                  <div class="text-[11px] text-muted-foreground">
                                    {formatSidebarLastUpdated(
                                      entry.completedAt ??
                                        entry.updatedAt ??
                                        null,
                                      "Unknown time"
                                    )}
                                    <Show when={entry.messageCount}>
                                      {" "}
                                      · {entry.messageCount} messages
                                    </Show>
                                  </div>
                                </div>
                                <Show when={entry.delta?.changes?.[0]}>
                                  <Badge
                                    variant="secondary"
                                    class="border-0 bg-background text-foreground text-[11px] shrink-0"
                                  >
                                    {formatDeltaValue(
                                      entry.delta!.changes[0]!.delta
                                    )}
                                  </Badge>
                                </Show>
                              </div>
                              <Show when={entry.delta?.summary}>
                                <p class="mt-1 text-xs text-muted-foreground">
                                  {entry.delta!.summary}
                                </p>
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                    </CardContent>
                  </Card>
                </Show>

                {/* Update button */}
                <Show when={hasEnoughMessages() && !isSyncing()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleStartAssessment}
                    disabled={!lastSyncStatus()?.canSync}
                    class={cn(
                      "w-full mt-6 py-5 rounded-xl border-none shadow-paper bg-card",
                      "text-[var(--construction-purple-text)] font-bold tracking-tight",
                      "hover:-translate-y-0.5 hover:shadow-lg hover:bg-transparent transition-all"
                    )}
                  >
                    <Sparkles class="h-4 w-4 mr-2" />
                    {lastSyncStatus()?.canSync
                      ? "Update Ditto's Understanding"
                      : `Available in ${formatHoursUntilNextSync(
                          lastSyncStatus()?.hoursUntilNextSync
                        )}`}
                  </Button>
                </Show>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </>
  )
}
