/**
 * PersonalitySidebarContent - Personality content for the right-hand sidebar.
 * Renders the same content as PersonalityAssessmentOverlay but without the modal wrapper.
 */
import {
  AlertCircle,
  Brain,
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
import { usePersonalityAssessments } from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
import {
  BigFiveResults as BigFiveResultsType,
  DISCResults as DISCResultsType,
  MBTIResults as MBTIResultsType,
  PersonalityAssessment,
} from "@/components/modals/PersonalityAssessments/types/assessmentTypes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
    iconBg: string
    accentText: string
    tint: string
  }
> = {
  "big-five": {
    label: "Big Five",
    subtitle: "Core personality traits",
    iconBg: "bg-[var(--construction-red)]",
    accentText: "text-[var(--construction-red-text)]",
    tint: "bg-[var(--construction-red-light)]",
  },
  disc: {
    label: "DISC",
    subtitle: "Communication style",
    iconBg: "bg-[var(--construction-green)]",
    accentText: "text-[var(--construction-green-text)]",
    tint: "bg-[var(--construction-green-light)]",
  },
  mbti: {
    label: "MBTI",
    subtitle: "Personality type",
    iconBg: "bg-[var(--construction-purple)]",
    accentText: "text-[var(--construction-purple-text)]",
    tint: "bg-[var(--construction-purple-light)]",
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

interface PersonalityMetric {
  key: string
  label: string
  value: number
  max: number
  display: string
  level?: string
  tone?: "red" | "green" | "gold" | "purple"
}

const progressColor = (tone: PersonalityMetric["tone"] = "purple") => {
  switch (tone) {
    case "red":
      return "bg-[var(--construction-red)]"
    case "green":
      return "bg-[var(--construction-green)]"
    case "gold":
      return "bg-[var(--construction-gold)]"
    case "purple":
    default:
      return "bg-[var(--construction-purple)]"
  }
}

const levelTone = (level?: string): PersonalityMetric["tone"] => {
  switch (level?.toLowerCase()) {
    case "high":
      return "green"
    case "moderate":
      return "gold"
    case "low":
      return "red"
    default:
      return "purple"
  }
}

const getAssessmentMetrics = (
  assessment: PersonalityAssessment
): PersonalityMetric[] => {
  switch (assessment.assessment_id) {
    case "big-five": {
      const results = assessment.results as BigFiveResultsType
      return Object.entries(results.dimension_scores || {})
        .map(([key, dimension]) => ({
          key,
          label: compactDimensionName(dimension.name),
          value: dimension.score,
          max: 5,
          display: `${dimension.score.toFixed(1)}/5`,
          level: dimension.level,
          tone: levelTone(dimension.level),
        }))
        .sort((a, b) => b.value - a.value)
    }
    case "disc": {
      const results = assessment.results as DISCResultsType
      return Object.entries(results.dimension_scores || {})
        .map(([key, dimension]) => {
          const tone: PersonalityMetric["tone"] =
            key === "influence" || key === "i"
              ? "green"
              : key === "dominance" || key === "d"
                ? "red"
                : key === "steadiness" || key === "s"
                  ? "gold"
                  : "purple"
          return {
            key,
            label: dimension.name,
            value: dimension.percentage,
            max: 100,
            display: `${Math.round(dimension.percentage)}%`,
            tone,
          }
        })
        .sort((a, b) => b.value - a.value)
    }
    case "mbti": {
      const results = assessment.results as MBTIResultsType
      return Object.entries(results.dimension_details || {}).map(
        ([key, dimension]) => ({
          key,
          label: dimension.preference,
          value: dimension.strength,
          max: 100,
          display: `${Math.round(dimension.strength)}%`,
          tone: "purple",
        })
      )
    }
    default:
      return []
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
  const selectedAssessmentConfig = createMemo(() => {
    const assessment = selectedOrLatestAssessment()
    return assessment ? ASSESSMENT_CONFIG[assessment.assessment_id] : null
  })
  const selectedAssessmentIcon = createMemo(() => {
    const assessment = selectedOrLatestAssessment()
    return assessment ? getAssessmentIcon(assessment.assessment_id) : Sparkles
  })
  const selectedAssessmentMetrics = createMemo(() => {
    const assessment = selectedOrLatestAssessment()
    if (!assessment) return []
    return getAssessmentMetrics(assessment)
  })
  const selectedDelta = createMemo(() => selectedOrLatestAssessment()?.delta)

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

  const renderAssessmentSummary = (assessment: PersonalityAssessment) => {
    switch (assessment.assessment_id) {
      case "big-five": {
        const results = assessment.results as BigFiveResultsType
        const strongest = Object.values(results.dimension_scores || {}).sort(
          (a, b) => b.score - a.score
        )[0]
        return strongest
          ? `${compactDimensionName(strongest.name)} ${strongest.score.toFixed(1)}/5`
          : "Trait scores"
      }
      case "disc": {
        const results = assessment.results as DISCResultsType
        const primary = results.primary_style?.name
        const secondary = results.secondary_style?.name
        return [primary, secondary].filter(Boolean).join(" + ") || "Style mix"
      }
      case "mbti": {
        const results = assessment.results as MBTIResultsType
        const strengths = Object.values(results.dimension_details || {})
        const clarity =
          strengths.reduce((sum, item) => sum + item.strength, 0) /
          Math.max(strengths.length, 1)
        return `${results.personality_type || "Type"} · ${Math.round(clarity)}% clarity`
      }
      default:
        return assessment.name
    }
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
                Personality Profile
              </h2>
              <p class="text-muted-foreground text-sm">
                What Ditto currently infers from your conversations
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
            <div class="mb-5 rounded-lg border border-border bg-card px-4 py-3">
              <div class="flex items-center gap-3">
                <div class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--construction-purple)] text-primary-foreground">
                  <Brain class="h-4 w-4" />
                  <div class="absolute -right-1 -top-1">
                    <Spinner size="xs" />
                  </div>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-semibold text-foreground">
                    Updating profile
                  </div>
                  <p class="truncate text-xs text-muted-foreground">
                    {syncStatus() || "Analyzing recent conversations"}
                  </p>
                </div>
              </div>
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
              <div class="space-y-5">
                <div class="flex items-center justify-between gap-3 border-b border-border pb-3">
                  <div class="min-w-0">
                    <div class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Last assessed
                    </div>
                    <div class="text-sm text-foreground">
                      {formatSidebarLastUpdated(
                        lastSyncStatus()?.lastSyncTime ?? null
                      )}
                    </div>
                  </div>
                  <div class="flex items-center gap-2">
                    <Badge
                      variant="secondary"
                      class="border-0 bg-secondary text-secondary-foreground"
                    >
                      {personalityQuery.assessments.length} profiles
                    </Badge>
                    <Show when={historyWithDeltas().length > 0}>
                      <Badge
                        variant="secondary"
                        class="border-0 bg-secondary text-secondary-foreground"
                      >
                        {historyWithDeltas().length} change
                        {historyWithDeltas().length === 1 ? "" : "s"}
                      </Badge>
                    </Show>
                  </div>
                </div>

                <div class="grid grid-cols-3 gap-2">
                  <For each={personalityQuery.assessments}>
                    {(assessment) => {
                      const config = ASSESSMENT_CONFIG[assessment.assessment_id]
                      const IconComponent = getAssessmentIcon(
                        assessment.assessment_id
                      )
                      const isSelected = createMemo(
                        () =>
                          selectedOrLatestAssessment()?.assessment_id ===
                          assessment.assessment_id
                      )

                      return (
                        <button
                          type="button"
                          class={cn(
                            "min-w-0 rounded-lg border border-border bg-card px-3 py-3 text-left transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            isSelected() &&
                              "border-primary bg-secondary/50 ring-1 ring-primary"
                          )}
                          onClick={() => setSelectedAssessment(assessment)}
                        >
                          <div class="flex items-center gap-2">
                            <span
                              class={cn(
                                "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-primary-foreground",
                                config?.iconBg
                              )}
                            >
                              <IconComponent class="h-3.5 w-3.5" />
                            </span>
                            <span class="min-w-0">
                              <span class="block truncate text-xs font-semibold text-foreground">
                                {config?.label || assessment.name}
                              </span>
                              <span class="block truncate text-[11px] text-muted-foreground">
                                {renderAssessmentSummary(assessment)}
                              </span>
                            </span>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>

                <Show when={selectedOrLatestAssessment()}>
                  <section class="rounded-xl border border-border bg-card p-5 shadow-paper">
                    <div class="mb-5 flex items-start gap-3">
                      <div
                        class={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-primary-foreground",
                          selectedAssessmentConfig()?.iconBg
                        )}
                      >
                        {(() => {
                          const IconComponent = selectedAssessmentIcon()
                          return <IconComponent class="h-5 w-5" />
                        })()}
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="flex items-start justify-between gap-3">
                          <div class="min-w-0">
                            <h3 class="text-base font-semibold text-foreground">
                              {selectedAssessmentConfig()?.label ||
                                selectedOrLatestAssessment()?.name}
                            </h3>
                            <p class="text-xs text-muted-foreground">
                              {selectedAssessmentConfig()?.subtitle}
                            </p>
                          </div>
                          <Show when={selectedDelta()?.changes?.[0]}>
                            <Badge
                              variant="secondary"
                              class="border-0 bg-secondary text-secondary-foreground"
                            >
                              {formatDeltaValue(
                                selectedDelta()!.changes[0]!.delta
                              )}
                            </Badge>
                          </Show>
                        </div>
                        <Show
                          when={selectedOrLatestAssessment()?.insight_summary}
                        >
                          <p class="mt-3 text-sm leading-relaxed text-foreground">
                            {selectedOrLatestAssessment()?.insight_summary}
                          </p>
                        </Show>
                      </div>
                    </div>

                    <Show when={selectedDelta()?.summary}>
                      <div class="mb-5 rounded-lg bg-secondary/35 px-3 py-2">
                        <div class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                          Change since previous assessment
                        </div>
                        <p class="mt-1 text-sm text-foreground">
                          {selectedDelta()?.summary}
                        </p>
                      </div>
                    </Show>

                    <div class="space-y-3">
                      <For each={selectedAssessmentMetrics()}>
                        {(metric) => (
                          <div class="grid grid-cols-[7.5rem_1fr_3.25rem] items-center gap-3">
                            <div class="min-w-0">
                              <div class="truncate text-sm font-medium text-foreground">
                                {metric.label}
                              </div>
                              <Show when={metric.level}>
                                <div class="text-[11px] capitalize text-muted-foreground">
                                  {metric.level}
                                </div>
                              </Show>
                            </div>
                            <div class="h-2 overflow-hidden rounded-full bg-secondary">
                              <div
                                class={cn(
                                  "h-full rounded-full transition-[width]",
                                  progressColor(metric.tone)
                                )}
                                style={{
                                  width: `${Math.min(
                                    100,
                                    (metric.value / metric.max) * 100
                                  )}%`,
                                }}
                              />
                            </div>
                            <div class="text-right text-sm font-semibold text-foreground">
                              {metric.display}
                            </div>
                          </div>
                        )}
                      </For>
                    </div>

                    <Switch>
                      <Match
                        when={
                          selectedOrLatestAssessment()?.assessment_id === "disc"
                        }
                      >
                        {(() => {
                          const results = selectedOrLatestAssessment()
                            ?.results as DISCResultsType
                          return (
                            <div class="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
                              <Badge
                                variant="secondary"
                                class="border-0 bg-[var(--construction-green-light)] text-[var(--construction-green-text)]"
                              >
                                <Heart class="mr-1 h-3 w-3" />
                                {results.primary_style?.name}
                              </Badge>
                              <Badge
                                variant="secondary"
                                class="border-0 bg-secondary text-secondary-foreground"
                              >
                                {results.secondary_style?.name}
                              </Badge>
                            </div>
                          )
                        })()}
                      </Match>
                      <Match
                        when={
                          selectedOrLatestAssessment()?.assessment_id === "mbti"
                        }
                      >
                        {(() => {
                          const results = selectedOrLatestAssessment()
                            ?.results as MBTIResultsType
                          return (
                            <div class="mt-5 border-t border-border pt-4">
                              <div class="text-2xl font-semibold tracking-tight text-foreground">
                                {results.personality_type}
                              </div>
                              <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
                                {results.type_description}
                              </p>
                            </div>
                          )
                        })()}
                      </Match>
                    </Switch>
                  </section>
                </Show>

                <Show when={personalityQuery.history.length > 0}>
                  <section class="border-t border-border pt-4">
                    <div class="mb-3 flex items-center justify-between gap-3">
                      <div class="flex items-center gap-2">
                        <Clock class="h-4 w-4 text-muted-foreground" />
                        <div class="text-sm font-semibold text-foreground">
                          Assessment history
                        </div>
                      </div>
                      <span class="text-xs text-muted-foreground">
                        {personalityQuery.history.length} runs
                      </span>
                    </div>
                    <div class="space-y-2">
                      <For each={personalityQuery.history.slice(0, 5)}>
                        {(entry) => (
                          <div class="rounded-lg bg-secondary/25 px-3 py-2">
                            <div class="flex items-center justify-between gap-3">
                              <div class="min-w-0">
                                <div class="text-xs font-medium text-foreground">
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
                  </section>
                </Show>

                <Show when={hasEnoughMessages() && !isSyncing()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleStartAssessment}
                    disabled={!lastSyncStatus()?.canSync}
                    class={cn(
                      "w-full border border-border bg-card py-5 text-sm font-semibold text-foreground shadow-paper",
                      "hover:bg-secondary/40 transition-colors"
                    )}
                  >
                    <Sparkles class="h-4 w-4 mr-2" />
                    {lastSyncStatus()?.canSync
                      ? "Update profile"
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
