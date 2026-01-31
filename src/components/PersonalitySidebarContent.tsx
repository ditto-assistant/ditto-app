/**
 * PersonalitySidebarContent - Personality content for the right-hand sidebar.
 * Renders the same content as PersonalityAssessmentOverlay but without the modal wrapper.
 */
import {
  AlertCircle,
  Brain,
  ChevronDown,
  ChevronRight,
  Info,
  Sparkles,
  UserCheck,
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
import { BigFivePentagon } from "@/components/modals/PersonalityAssessments/components/BigFivePentagon"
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

// Assessment type icons and colors
const ASSESSMENT_CONFIG = {
  bigfive: {
    icon: "🎯",
    color: "from-blue-500 to-cyan-500",
    bgColor: "bg-blue-500/10",
  },
  disc: {
    icon: "💼",
    color: "from-green-500 to-emerald-500",
    bgColor: "bg-green-500/10",
  },
  mbti: {
    icon: "🧠",
    color: "from-purple-500 to-pink-500",
    bgColor: "bg-purple-500/10",
  },
}

export default function PersonalitySidebarContent() {
  const { user } = useAuth()
  const { count: messageCount, loading: memoryCountLoading } = useMemoryCount()
  const { assessments, loading, error, refetch } = usePersonalityAssessments()
  const jobStatusQuery = usePersonalityJobStatus()
  const lastSyncQuery = usePersonalityLastSync()
  const [selectedAssessment, setSelectedAssessment] =
    createSignal<PersonalityAssessment | null>(null)

  // Derive sync state from API data
  const isSyncing = createMemo(
    () =>
      jobStatusQuery.data?.status.status === "processing" ||
      jobStatusQuery.data?.status.status === "pending"
  )
  const syncStatus = createMemo(
    () => jobStatusQuery.data?.status.errorMessage || null
  )

  // Combine rate limit data with job status for full sync status
  const lastSyncStatus = createMemo((): LastSyncStatus | null => {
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

  const hasEnoughMessages = createMemo(() => messageCount >= 30)
  const isLoading = createMemo(
    () => loading || memoryCountLoading || lastSyncQuery.isLoading
  )

  // Handle sync completion
  createEffect(() => {
    const jobData = jobStatusQuery.data?.status
    if (jobData?.status === "completed") {
      refetch()
    } else if (jobData?.status === "error") {
      toast.error(
        jobData.errorMessage || "Ditto couldn't update their understanding"
      )
    }
  })

  const handleRefresh = () => {
    refetch()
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
      await triggerPersonalityAssessment(currentUser.uid)
      toast.success("Starting personality analysis...")
      jobStatusQuery.refetch()
    } catch {
      toast.error("Failed to start personality analysis")
    }
  }

  // Render selected assessment detail
  const renderAssessmentDetail = (assessment: PersonalityAssessment) => {
    return (
      <div class="flex flex-col h-full">
        {/* Back button */}
        <div class="p-3 border-b border-border flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedAssessment(null)}
          >
            <ChevronDown class="h-4 w-4 rotate-90" />
            Back
          </Button>
          <span class="text-sm font-medium">{assessment.assessmentType}</span>
        </div>

        {/* Assessment content */}
        <div class="flex-1 overflow-y-auto p-4">
          <Switch>
            <Match when={assessment.assessmentType === "bigfive"}>
              <BigFiveResults
                results={assessment.results as BigFiveResultsType}
              />
            </Match>
            <Match when={assessment.assessmentType === "disc"}>
              <DISCResults results={assessment.results as DISCResultsType} />
            </Match>
            <Match when={assessment.assessmentType === "mbti"}>
              <MBTIResults results={assessment.results as MBTIResultsType} />
            </Match>
          </Switch>
        </div>
      </div>
    )
  }

  return (
    <Show
      when={!selectedAssessment()}
      fallback={renderAssessmentDetail(selectedAssessment()!)}
    >
      <div class="flex flex-col h-full bg-background text-foreground">
        <div class="flex-1 overflow-y-auto p-4">
          {/* Header */}
          <div class="mb-4">
            <h2 class="text-lg font-bold text-foreground">
              Ditto's Personality
            </h2>
            <p class="text-muted-foreground text-sm">
              How well does Ditto know you?
            </p>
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
          <Switch>
            {/* Loading state */}
            <Match when={isLoading()}>
              <div class="flex items-center justify-center h-48">
                <div class="flex flex-col items-center gap-3">
                  <Spinner size="lg" />
                  <p class="text-muted-foreground text-sm">Loading...</p>
                </div>
              </div>
            </Match>

            {/* Error state */}
            <Match when={error}>
              <ErrorState
                class="h-48"
                iconBgClass="bg-red-100 dark:bg-red-900/20"
                icon={<AlertCircle class="h-6 w-6 text-red-500" />}
                title="Couldn't load insights"
                message={error || "An error occurred"}
                onRetry={handleRefresh}
                retryLabel="Retry"
              />
            </Match>

            {/* Empty state */}
            <Match when={assessments.length === 0 && !isSyncing()}>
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
                    : `Send ${30 - messageCount} more messages to unlock`}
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
            </Match>

            {/* Assessments list */}
            <Match when={assessments.length > 0}>
              <div class="space-y-3">
                {/* Last sync info */}
                <Show when={lastSyncStatus()?.lastSyncTime}>
                  <div class="text-xs text-muted-foreground mb-2">
                    Last updated:{" "}
                    {formatShortDateTime(lastSyncStatus()!.lastSyncTime!)}
                  </div>
                </Show>

                {/* Assessment cards */}
                <For each={assessments}>
                  {(assessment) => {
                    const config =
                      ASSESSMENT_CONFIG[
                        assessment.assessmentType as keyof typeof ASSESSMENT_CONFIG
                      ]

                    return (
                      <Card
                        class={cn(
                          "border-border cursor-pointer transition-all hover:shadow-md",
                          config?.bgColor
                        )}
                        onClick={() => setSelectedAssessment(assessment)}
                      >
                        <CardContent class="p-3">
                          <div class="flex items-center justify-between">
                            <div class="flex items-center gap-2">
                              <span class="text-lg">{config?.icon}</span>
                              <div>
                                <div class="font-medium text-sm capitalize">
                                  {assessment.assessmentType}
                                </div>
                                <Show
                                  when={
                                    assessment.assessmentType === "bigfive" &&
                                    (assessment.results as BigFiveResultsType)
                                      .traits
                                  }
                                >
                                  <div class="h-8 w-20 mt-1">
                                    <BigFivePentagon
                                      traits={
                                        (
                                          assessment.results as BigFiveResultsType
                                        ).traits
                                      }
                                      size={40}
                                      interactive={false}
                                    />
                                  </div>
                                </Show>
                                <Show
                                  when={assessment.assessmentType === "mbti"}
                                >
                                  <Badge
                                    variant="secondary"
                                    class="text-xs mt-1"
                                  >
                                    {
                                      (assessment.results as MBTIResultsType)
                                        .type
                                    }
                                  </Badge>
                                </Show>
                                <Show
                                  when={assessment.assessmentType === "disc"}
                                >
                                  <Badge
                                    variant="secondary"
                                    class="text-xs mt-1"
                                  >
                                    {
                                      (assessment.results as DISCResultsType)
                                        .primaryStyle
                                    }
                                  </Badge>
                                </Show>
                              </div>
                            </div>
                            <ChevronRight class="h-4 w-4 text-muted-foreground" />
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
  )
}
