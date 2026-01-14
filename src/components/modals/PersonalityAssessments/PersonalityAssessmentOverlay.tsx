import {
  AlertCircle,
  Award,
  Brain,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Coffee,
  Heart,
  Info,
  Loader2,
  X as LucideX,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Star,
  Target,
  Timer,
  User,
  Users,
  Zap,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { triggerPersonalityAssessment } from "@/api/personalitySync"
import Modal from "@/components/modals/Modal"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { createMemoryCount } from "@/hooks/useMemoryCount"
import {
  usePersonalityJobStatus,
  usePersonalityLastSync,
} from "@/hooks/usePersonalitySyncStatus"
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
  const { user } = useAuth()
  const { count: messageCount, loading: memoryCountLoading } =
    createMemoryCount()
  const { assessments, loading, error, refetch } = usePersonalityAssessments(
    () => user()?.uid
  )
  // Don't destructure solid-query results - access properties directly to maintain reactivity
  const jobStatusQuery = usePersonalityJobStatus(user()?.uid)
  const lastSyncQuery = usePersonalityLastSync(user()?.uid)
  const [selectedAssessment, setSelectedAssessment] =
    createSignal<PersonalityAssessment | null>(null)
  const [showInfoModal, setShowInfoModal] = createSignal(false)
  // Track which personality cards are expanded (all start collapsed)
  // Using createStore for fine-grained reactivity per card
  const [expandedCards, setExpandedCards] = createStore<boolean[]>([])

  // Toggle a card's expanded/collapsed state
  const toggleCard = (index: number) => {
    setExpandedCards(index, (prev) => !prev)
  }

  // Derive sync state from API data (JobStatus has nested status object)
  const isSyncing = createMemo(
    () =>
      jobStatusQuery.data?.status.status === "processing" ||
      jobStatusQuery.data?.status.status === "pending"
  )
  const syncStatus = createMemo(
    () => jobStatusQuery.data?.status.errorMessage || null
  )

  // Use rate limit data from v4 API, fallback to job status if not available
  const lastSyncStatus = createMemo((): LastSyncStatus | null => {
    const lastSyncData = lastSyncQuery.data
    const jobStatusData = jobStatusQuery.data
    if (lastSyncData) {
      return {
        canSync: lastSyncData.canSync,
        lastSyncTime: lastSyncData.lastSyncTime || null,
        hoursUntilNextSync: lastSyncData.hoursUntilNextSync,
        isProcessing: lastSyncData.isProcessing,
        status: lastSyncData.status || undefined,
      }
    }
    // Fallback to job status if combined data not available
    if (jobStatusData) {
      const status = jobStatusData.status
      return {
        canSync: status.status !== "processing" && status.status !== "pending",
        lastSyncTime: status.startedAt || null,
        hoursUntilNextSync: 24,
        isProcessing:
          status.status === "processing" || status.status === "pending",
        status: status.status,
      }
    }
    return null
  })

  // Use memory count from the dedicated hook
  const hasEnoughMessages = createMemo(() => messageCount >= 30)

  // Consolidated loading state for cleaner Switch/Match conditions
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
      toast.error(
        `Ditto needs more conversations to understand your personality. You have ${messageCount} memories - share 30 to unlock insights!`
      )
      return
    }

    // Check rate limiting
    const currentLastSyncStatus = lastSyncStatus()
    if (currentLastSyncStatus && !currentLastSyncStatus.canSync) {
      toast.error(
        `Ditto can update their understanding again in ${currentLastSyncStatus.hoursUntilNextSync.toFixed(1)} hours`
      )
      return
    }

    // Prevent starting if already in progress
    if (isSyncing()) {
      toast.info("Ditto is already getting to know you better")
      return
    }

    try {
      // Call the backend API to start the assessment job
      // The server manages status updates automatically
      const result = await triggerPersonalityAssessment(currentUser.uid)

      if (result instanceof Error) {
        throw result
      }

      if (!result.success) {
        throw new Error(result.message || "Failed to start assessment")
      }

      // Show success message
      toast.success(
        "Ditto is getting to know you better! Check back in a few minutes."
      )

      // Refetch job status to show processing state
      jobStatusQuery.refetch()
    } catch (err) {
      console.error("Failed to start personality assessment:", err)
      toast.error(err instanceof Error ? err.message : "Failed to start sync")
    }
  }

  const formatDate = (dateString: string | null) => {
    if (!dateString) return "Unknown"
    return new Date(dateString).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  const formatLastSyncTime = (dateString: string | null) => {
    if (!dateString) return "Never"
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  const getAssessmentGradient = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return "from-blue-500 to-blue-600"
      case "mbti":
        return "from-purple-500 to-purple-600"
      case "disc":
        return "from-green-500 to-green-600"
      default:
        return "from-gray-500 to-gray-600"
    }
  }

  const getFriendlyAssessmentName = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return "Your Core Nature"
      case "mbti":
        return "How You See the World"
      case "disc":
        return "Your Connection Style"
      default:
        return "Your Personality"
    }
  }

  const getFriendlyDescription = (assessmentId: string) => {
    switch (assessmentId) {
      case "big-five":
        return "The fundamental qualities that shape your personality"
      case "mbti":
        return "How you process the world and make decisions"
      case "disc":
        return "How you connect and collaborate with others"
      default:
        return "Insights about who you are"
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
            label: "Complexity",
            description: "Profile complexity",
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
          label: "Complexity",
          description: "How varied your personality dimensions are",
        }
      }

      case "mbti": {
        const mbtiResults = assessment.results as MBTIResultsType
        if (!mbtiResults.dimension_details)
          return { value: "N/A", label: "Clarity", description: "Type clarity" }

        // Calculate type clarity based on average preference strength
        const strengths = Object.values(mbtiResults.dimension_details).map(
          (d) => d.strength
        )
        const avgClarity =
          strengths.reduce((a, b) => a + b, 0) / strengths.length

        return {
          value: `${Math.round(avgClarity)}%`,
          label: "Clarity",
          description: "How clear your type preferences are",
        }
      }

      case "disc": {
        const discResults = assessment.results as DISCResultsType
        if (!discResults.dimension_scores)
          return {
            value: "N/A",
            label: "Balance",
            description: "Style balance",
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
          label: "Adaptability",
          description: "How flexible your interaction style is",
        }
      }

      default:
        return { value: "N/A", label: "Score", description: "Insight score" }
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
              <h4 class="font-medium text-sm mb-2">Your Strongest Qualities</h4>
              <div class="space-y-1">
                <For each={sortedDimensions}>
                  {([key, dim]) => (
                    <div class="flex items-center justify-between text-sm min-w-0">
                      <span class="capitalize shrink-0">{key}</span>
                      <div class="flex items-center gap-1 min-w-0 ml-2">
                        <div class="flex shrink-0">
                          <Index each={[...Array(5)]}>
                            {(_, i) => (
                              <Star
                                class={cn(
                                  "h-3 w-3",
                                  i < Math.round(dim.score)
                                    ? "text-yellow-400 fill-current"
                                    : "text-gray-300"
                                )}
                              />
                            )}
                          </Index>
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
              <div class="inline-flex items-center gap-2 px-4 py-2 bg-purple-100 dark:bg-purple-900/20 rounded-full">
                <Brain class="h-4 w-4 text-purple-600 dark:text-purple-400" />
                <span class="text-lg font-bold text-purple-800 dark:text-purple-300">
                  {mbtiResults.personality_type || "Unique"}
                </span>
                <span class="text-sm text-purple-600 dark:text-purple-400">
                  Type
                </span>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <For each={dimensionEntries}>
                {([key, details]) => (
                  <div class="flex items-center justify-between p-2 bg-muted/50 rounded min-w-0">
                    <span class="font-medium shrink-0">
                      {key === "E"
                        ? "Energy"
                        : key === "S"
                          ? "Info"
                          : key === "T"
                            ? "Decisions"
                            : "Structure"}
                    </span>
                    <div class="flex items-center gap-1 min-w-0 ml-2">
                      <span class="text-xs font-medium shrink-0">
                        {details.preference}
                      </span>
                      <div class="w-6 sm:w-8 h-1 bg-gray-200 rounded-full overflow-hidden shrink-0">
                        <div
                          class="h-full bg-purple-500 rounded-full transition-all duration-300"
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
              <div class="flex items-center gap-1 px-3 py-1 bg-green-100 dark:bg-green-900/20 rounded-full">
                <Award class="h-3 w-3 text-green-600 dark:text-green-400" />
                <span class="text-sm font-medium text-green-800 dark:text-green-300">
                  {discResults.primary_style?.id === "d"
                    ? "Direct"
                    : discResults.primary_style?.id === "i"
                      ? "Inspiring"
                      : discResults.primary_style?.id === "s"
                        ? "Supportive"
                        : discResults.primary_style?.id === "c"
                          ? "Careful"
                          : "Balanced"}{" "}
                  Leader
                </span>
              </div>
              <div class="flex items-center gap-1 px-3 py-1 bg-blue-100 dark:bg-blue-900/20 rounded-full">
                <Users class="h-3 w-3 text-blue-600 dark:text-blue-400" />
                <span class="text-sm font-medium text-blue-800 dark:text-blue-300">
                  {discResults.secondary_style?.id === "d"
                    ? "Direct"
                    : discResults.secondary_style?.id === "i"
                      ? "Inspiring"
                      : discResults.secondary_style?.id === "s"
                        ? "Supportive"
                        : discResults.secondary_style?.id === "c"
                          ? "Careful"
                          : "Balanced"}{" "}
                  Support
                </span>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <For each={dimensionEntries}>
                {([key, dim]) => (
                  <div class="flex items-center justify-between p-2 bg-muted/50 rounded min-w-0">
                    <span class="font-medium capitalize shrink-0">
                      {key === "d"
                        ? "Direct"
                        : key === "i"
                          ? "Inspiring"
                          : key === "s"
                            ? "Supportive"
                            : "Careful"}
                    </span>
                    <div class="flex items-center gap-1 min-w-0 ml-2">
                      <div class="w-8 sm:w-12 h-1 bg-gray-200 rounded-full overflow-hidden shrink-0">
                        <div
                          class="h-full bg-linear-to-r from-green-400 to-green-600 rounded-full transition-all duration-300"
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
            Personality insights available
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
              ← Back to Your Insights
            </Button>
            <p>This insight type isn&apos;t supported for display yet</p>
          </div>
        )
    }
  }

  // Info Modal Component - rendered as an overlay
  const InfoModal = () => (
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div class="bg-background border border-border rounded-lg shadow-xl max-w-md mx-4 max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between p-4 border-b border-border">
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
                      Tell Ditto about your day, challenges, wins, thoughts, and
                      feelings. The more authentic conversations you have, the
                      better they understand you.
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
                      meaningful connections. How you relate to others reveals a
                      lot about your personality.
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
                      Discuss your dreams, goals, what motivates you, and what
                      you&apos;re working toward. Your ambitions shape who you
                      are.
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
                      Don&apos;t try to impress or perform. Just be genuine in
                      your conversations. Ditto learns best when you&apos;re
                      being authentically you.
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
              Think of Ditto as a close friend you&apos;re meeting for coffee.
              Share the good, the challenging, and everything in between. The
              richer your conversations, the deeper their understanding.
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
  )

  const sortedAssessments = createMemo(() => {
    return [...assessments].sort((a, b) => {
      const order = ["big-five", "mbti", "disc"]
      return order.indexOf(a.assessment_id) - order.indexOf(b.assessment_id)
    })
  })

  // Use Show for reactive conditional rendering (not early return which breaks SolidJS)
  return (
    <Show
      when={selectedAssessment()}
      fallback={
        <>
          <Modal id="personalityAssessments" title="Ditto's Personality">
            <div class="flex flex-col h-full bg-background text-foreground">
              <div class="flex-1 overflow-y-auto p-4 sm:p-6">
                {/* Header with Info Button */}
                <div class="flex items-start justify-between mb-4 sm:mb-6 gap-3">
                  <div class="min-w-0 flex-1">
                    <h2 class="text-xl sm:text-2xl font-bold text-foreground">
                      How Well Does Ditto Know You?
                    </h2>
                    <p class="text-muted-foreground mt-1 text-sm sm:text-base">
                      Based on your conversations and shared experiences
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowInfoModal(true)}
                    class="text-muted-foreground hover:text-foreground shrink-0"
                  >
                    <Info class="h-4 w-4 sm:h-5 sm:w-5" />
                  </Button>
                </div>

                {/* Syncing indicator - can appear alongside other states */}
                <Show when={isSyncing()}>
                  <div class="mb-6">
                    <Card class="border-border bg-linear-to-r from-purple-500/10 to-pink-500/10 shadow-lg">
                      <CardContent class="p-6">
                        <div class="flex items-center gap-4">
                          <div class="relative">
                            <div class="w-12 h-12 border-4 border-muted border-t-primary rounded-full animate-spin"></div>
                            <Brain class="absolute inset-0 m-auto h-6 w-6 text-primary" />
                          </div>
                          <div class="flex-1">
                            <h3 class="font-semibold text-lg text-foreground mb-1">
                              Ditto is Getting to Know You Better
                            </h3>
                            <p class="text-purple-600 dark:text-purple-400 font-medium">
                              {syncStatus() ||
                                "Analyzing your conversations and shared experiences..."}
                            </p>
                            <p class="text-sm text-muted-foreground mt-2">
                              This typically takes 3-5 minutes. Feel free to
                              close the app and check back later - Ditto keeps
                              learning in the background!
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
                          <div class="w-16 h-16 border-4 border-muted border-t-primary rounded-full animate-spin"></div>
                          <Sparkles class="absolute inset-0 m-auto h-6 w-6 text-primary" />
                        </div>
                        <p class="text-muted-foreground font-medium">
                          Loading Ditto&apos;s understanding of you...
                        </p>
                      </div>
                    </div>
                  </Match>

                  {/* Error state */}
                  <Match when={error}>
                    <div class="flex flex-col items-center justify-center h-64">
                      <div class="text-center max-w-md">
                        <div class="w-16 h-16 bg-red-100 dark:bg-red-900/20 rounded-full flex items-center justify-center mx-auto mb-4">
                          <AlertCircle class="h-8 w-8 text-red-500" />
                        </div>
                        <h3 class="text-lg font-semibold text-foreground mb-2">
                          Couldn&apos;t load personality insights
                        </h3>
                        <p class="text-muted-foreground mb-4">{error}</p>
                        <Button
                          onClick={handleRefresh}
                          class="bg-primary hover:bg-primary/90"
                        >
                          <RefreshCw class="h-4 w-4 mr-2" />
                          Try Again
                        </Button>
                      </div>
                    </div>
                  </Match>

                  {/* Empty state - no assessments and not syncing */}
                  <Match when={assessments.length === 0 && !isSyncing()}>
                    <div class="text-center max-w-lg mx-auto">
                      <div class="mb-8">
                        <div class="w-24 h-24 bg-linear-to-r from-purple-500 to-pink-500 rounded-full flex items-center justify-center mx-auto mb-6 shadow-lg">
                          <Brain class="h-12 w-12 text-white" />
                        </div>
                        <h3 class="text-2xl font-bold text-foreground mb-2">
                          Help Ditto Understand You Better
                        </h3>
                        <p class="text-muted-foreground mb-8">
                          The more you share about yourself, the better Ditto
                          can understand your personality and provide
                          personalized insights
                        </p>
                      </div>

                      {/* Requirements Card */}
                      <Card class="border-border shadow-lg mb-6">
                        <CardContent class="p-6">
                          <div class="flex items-center gap-3 mb-4">
                            <div class="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/20">
                              <MessageSquare class="h-5 w-5 text-blue-600 dark:text-blue-400" />
                            </div>
                            <h4 class="font-semibold text-foreground">
                              Building Your Connection with Ditto
                            </h4>
                          </div>

                          <div class="space-y-3">
                            <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                              <span class="text-foreground">
                                Conversations shared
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
                                      ? "bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-300"
                                      : ""
                                  }
                                >
                                  {messageCount} / 30
                                </Badge>
                                <Show when={hasEnoughMessages()}>
                                  <CheckCircle class="h-4 w-4 text-green-600 dark:text-green-400" />
                                </Show>
                              </div>
                            </div>

                            <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                              <span class="text-foreground">
                                Update frequency
                              </span>
                              <Badge variant="outline" class="border-border">
                                <Clock class="h-3 w-3 mr-1" />
                                Once per day
                              </Badge>
                            </div>

                            <Show when={lastSyncStatus()?.lastSyncTime}>
                              <div class="flex items-center justify-between p-3 bg-muted rounded-lg">
                                <span class="text-foreground">
                                  Last understanding update
                                </span>
                                <span class="text-sm text-muted-foreground">
                                  {formatLastSyncTime(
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
                                  Share {30 - messageCount} more conversations
                                </span>
                              </div>
                              <p class="text-sm text-amber-700 dark:text-amber-300">
                                Keep talking with Ditto about your life, goals,
                                thoughts, and experiences. The more you share,
                                the better they understand you!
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
                                  Next update available in{" "}
                                  {lastSyncStatus()!.hoursUntilNextSync.toFixed(
                                    1
                                  )}{" "}
                                  hours
                                </span>
                              </div>
                              <p class="text-sm text-orange-700 dark:text-orange-300">
                                Ditto can update their understanding once per
                                day. Come back later for fresh insights!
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
                            ? "bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white shadow-purple-500/25"
                            : "bg-muted text-muted-foreground cursor-not-allowed"
                        )}
                      >
                        <Sparkles class="h-5 w-5 mr-2" />
                        Update Ditto&apos;s Understanding
                      </Button>
                    </div>
                  </Match>

                  {/* Success state - has assessments */}
                  <Match when={assessments.length > 0}>
                    <div class="space-y-6">
                      {/* Update Button for existing users */}
                      <Show when={hasEnoughMessages()}>
                        <Card class="border-2 border-dashed border-border bg-linear-to-r from-purple-500/10 to-pink-500/10 hover:shadow-lg transition-shadow">
                          <CardContent class="p-4 sm:p-6">
                            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                              <div class="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                <div class="p-2 sm:p-3 rounded-xl bg-linear-to-r from-purple-500 to-pink-500 shadow-lg shrink-0">
                                  <Sparkles class="h-5 w-5 sm:h-6 sm:w-6 text-white" />
                                </div>
                                <div class="min-w-0 flex-1">
                                  <h3 class="font-semibold text-base sm:text-lg text-foreground">
                                    Update Ditto&apos;s Understanding
                                  </h3>
                                  <div class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 text-xs sm:text-sm text-muted-foreground">
                                    <span>
                                      Refresh insights based on recent
                                      conversations
                                    </span>
                                    <Show when={lastSyncStatus()?.lastSyncTime}>
                                      <span class="text-xs">
                                        Last update:{" "}
                                        {formatLastSyncTime(
                                          lastSyncStatus()!.lastSyncTime
                                        )}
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
                                    class="text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-700 text-xs"
                                  >
                                    <Timer class="h-3 w-3 mr-1" />
                                    {lastSyncStatus()!.hoursUntilNextSync.toFixed(
                                      1
                                    )}
                                    h remaining
                                  </Badge>
                                </Show>
                                <Button
                                  onClick={handleStartAssessment}
                                  disabled={!canSync()}
                                  size="sm"
                                  class={cn(
                                    "shadow-lg transition-all duration-200",
                                    canSync()
                                      ? "bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white"
                                      : "bg-muted text-muted-foreground cursor-not-allowed"
                                  )}
                                >
                                  <Show
                                    when={isSyncing()}
                                    fallback={
                                      <>
                                        <Zap class="h-4 w-4 mr-2" />
                                        Update Now
                                      </>
                                    }
                                  >
                                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                                    Updating...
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
                            <Card class="border-0 shadow-lg bg-card pt-0 min-w-0 overflow-hidden">
                              <div
                                class={cn(
                                  "h-2 bg-linear-to-r",
                                  getAssessmentGradient(
                                    assessment.assessment_id
                                  )
                                )}
                              />
                              {/* Collapsible Header - clickable to toggle */}
                              <button
                                type="button"
                                class="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded-b-lg"
                                onClick={() => toggleCard(index())}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault()
                                    toggleCard(index())
                                  }
                                }}
                                aria-expanded={expandedCards[index()]}
                                aria-controls={`card-content-${index()}`}
                              >
                                <CardHeader class="pb-3 hover:bg-muted/30 transition-colors">
                                  <div class="flex items-center justify-between gap-3">
                                    <div class="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                      <div
                                        class={cn(
                                          "p-2 sm:p-3 rounded-xl bg-linear-to-r text-white shadow-lg shrink-0",
                                          getAssessmentGradient(
                                            assessment.assessment_id
                                          )
                                        )}
                                      >
                                        {getInsightIcon(
                                          assessment.assessment_id
                                        )}
                                      </div>
                                      <div class="flex-1 min-w-0">
                                        <CardTitle class="text-lg sm:text-xl font-bold text-foreground">
                                          {getFriendlyAssessmentName(
                                            assessment.assessment_id
                                          )}
                                        </CardTitle>
                                        <p class="text-muted-foreground mt-1 text-xs sm:text-sm">
                                          {getFriendlyDescription(
                                            assessment.assessment_id
                                          )}
                                        </p>
                                      </div>
                                    </div>
                                    <div class="flex items-center gap-2 shrink-0">
                                      <Show when={!expandedCards[index()]}>
                                        <div class="hidden sm:flex items-center gap-1 px-2 py-1 bg-muted/50 rounded-full">
                                          <Sparkles class="h-3 w-3 text-primary" />
                                          <span class="text-xs font-medium text-muted-foreground">
                                            Tap to view
                                          </span>
                                        </div>
                                      </Show>
                                      <div
                                        class={cn(
                                          "p-1 rounded-full transition-transform duration-200",
                                          expandedCards[index()]
                                            ? "rotate-180"
                                            : ""
                                        )}
                                      >
                                        <ChevronDown class="h-5 w-5 text-muted-foreground" />
                                      </div>
                                    </div>
                                  </div>
                                </CardHeader>
                              </button>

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
                                    <div class="bg-muted/30 rounded-lg p-3 sm:p-4">
                                      {renderInlineResults(assessment)}
                                    </div>

                                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                                      <div class="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 text-sm text-muted-foreground">
                                        <div class="flex items-center gap-2 px-3 py-2 bg-linear-to-r from-blue-50 to-purple-50 dark:from-blue-900/20 dark:to-purple-900/20 rounded-lg border border-blue-200 dark:border-blue-800 w-fit">
                                          <div class="text-center">
                                            <div class="text-lg font-bold text-blue-600 dark:text-blue-400">
                                              {
                                                getUniqueMetric(assessment)
                                                  .value
                                              }
                                            </div>
                                            <div class="text-xs text-blue-500 dark:text-blue-400 font-medium">
                                              {
                                                getUniqueMetric(assessment)
                                                  .label
                                              }
                                            </div>
                                          </div>
                                        </div>
                                        <div class="flex items-center gap-1">
                                          <Sparkles class="h-4 w-4 text-purple-500 shrink-0" />
                                          <span class="text-xs sm:text-sm">
                                            Discovered{" "}
                                            {formatDate(
                                              assessment.completed_at
                                            )}
                                          </span>
                                        </div>
                                      </div>
                                      <Button
                                        variant="default"
                                        size="sm"
                                        class="bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white shrink-0 self-start sm:self-center"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setSelectedAssessment(assessment)
                                        }}
                                      >
                                        View Full Details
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

          {/* Info Modal */}
          <Show when={showInfoModal()}>
            <InfoModal />
          </Show>
        </>
      }
    >
      {/* Detail view when an assessment is selected - uses callback form for typed accessor */}
      {(assessment) => (
        <Modal
          id="personalityAssessments"
          title={getFriendlyAssessmentName(assessment().assessment_id)}
        >
          {renderAssessmentResults(assessment())}
        </Modal>
      )}
    </Show>
  )
}
