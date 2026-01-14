import { ArrowLeft, ChevronDown, User } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AssessmentAnswer } from "../types/assessmentTypes"

interface MBTIResults {
  personality_type: string
  type_description: string
  dimension_details: {
    [key: string]: {
      preference: string
      strength: number
    }
  }
}

interface MBTIResultsProps {
  results: MBTIResults
  answers: AssessmentAnswer[]
  onBack: () => void
}

const MBTIResults = (props: MBTIResultsProps) => {
  const [showAnswers, setShowAnswers] = createSignal(false)

  const getDimensionName = (dimId: string) => {
    switch (dimId) {
      case "ei":
        return "Extraversion (E) vs. Introversion (I)"
      case "sn":
        return "Sensing (S) vs. Intuition (N)"
      case "tf":
        return "Thinking (T) vs. Feeling (F)"
      case "jp":
        return "Judging (J) vs. Perceiving (P)"
      default:
        return dimId.toUpperCase()
    }
  }

  const getPreferenceColor = (preference: string) => {
    switch (preference.toLowerCase()) {
      case "e":
      case "s":
      case "t":
      case "j":
        return "bg-blue-100 text-blue-800 border-blue-200"
      case "i":
      case "n":
      case "f":
      case "p":
        return "bg-purple-100 text-purple-800 border-purple-200"
      default:
        return "bg-gray-100 text-gray-800 border-gray-200"
    }
  }

  const getTypeColor = (type: string) => {
    // Color based on temperament groups
    const analysts = ["NT"]
    const diplomats = ["NF"]
    const sentinels = ["SJ"]
    const explorers = ["SP"]

    const typePattern = type.substring(1, 3)

    if (analysts.includes(typePattern))
      return "bg-green-100 text-green-800 border-green-200"
    if (diplomats.includes(typePattern))
      return "bg-purple-100 text-purple-800 border-purple-200"
    if (sentinels.includes(typePattern))
      return "bg-blue-100 text-blue-800 border-blue-200"
    if (explorers.includes(typePattern))
      return "bg-orange-100 text-orange-800 border-orange-200"

    return "bg-gray-100 text-gray-800 border-gray-200"
  }

  return (
    <div class="flex flex-col h-full p-4 bg-background text-foreground">
      <div class="flex items-center gap-4 mb-6">
        <Button
          variant="outline"
          onClick={props.onBack}
          class="flex items-center gap-2"
        >
          <ArrowLeft class="h-4 w-4" />
          Back
        </Button>
        <div class="flex items-center gap-2">
          <User class="h-5 w-5 text-purple-600" />
          <h2 class="text-xl font-semibold">MBTI Personality Results</h2>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto space-y-6">
        {/* Personality Type */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Your Personality Type</CardTitle>
          </CardHeader>
          <CardContent class="text-center space-y-4">
            <div class="flex justify-center">
              <Badge
                variant="outline"
                class={`text-3xl font-bold py-3 px-6 ${getTypeColor(props.results.personality_type)}`}
              >
                {props.results.personality_type}
              </Badge>
            </div>
            <p class="text-lg text-muted-foreground leading-relaxed max-w-2xl mx-auto">
              {props.results.type_description}
            </p>
          </CardContent>
        </Card>

        {/* Dimension Details */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Personality Dimensions</CardTitle>
          </CardHeader>
          <CardContent class="space-y-6">
            <For each={Object.entries(props.results.dimension_details)}>
              {([dimId, details]) => (
                <div class="space-y-3">
                  <div class="flex items-center justify-between">
                    <h3 class="font-medium">{getDimensionName(dimId)}</h3>
                    <div class="flex items-center gap-2">
                      <Badge
                        variant="outline"
                        class={getPreferenceColor(details.preference)}
                      >
                        {details.preference}
                      </Badge>
                      <span class="text-sm text-muted-foreground">
                        {details.strength}%
                      </span>
                    </div>
                  </div>
                  <div class="h-3 bg-muted rounded-full overflow-hidden">
                    <div
                      class="h-full bg-purple-500 rounded-full transition-all"
                      style={{ width: `${details.strength}%` }}
                    />
                  </div>
                </div>
              )}
            </For>
          </CardContent>
        </Card>

        {/* Assessment Summary */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Assessment Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <div class="grid grid-cols-2 gap-4 text-center">
              <div class="p-4 bg-muted/30 rounded-lg">
                <div class="text-2xl font-bold text-purple-600">
                  {(props.answers || []).length}
                </div>
                <div class="text-sm text-muted-foreground">
                  Questions Answered
                </div>
              </div>
              <div class="p-4 bg-muted/30 rounded-lg">
                <div class="text-2xl font-bold text-blue-600">
                  {Object.keys(props.results.dimension_details).length}
                </div>
                <div class="text-sm text-muted-foreground">
                  Dimensions Analyzed
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* How Ditto Answered */}
        <Card>
          <CardHeader
            class="cursor-pointer"
            onClick={() => setShowAnswers(!showAnswers())}
          >
            <div class="flex items-center justify-between">
              <CardTitle class="text-lg">How Ditto Answered</CardTitle>
              <ChevronDown
                class={`h-5 w-5 transition-transform ${showAnswers() ? "rotate-180" : ""}`}
              />
            </div>
          </CardHeader>
          <Show when={showAnswers()}>
            <CardContent class="space-y-4 max-h-96 overflow-y-auto">
              <For each={props.answers}>
                {(answer) => (
                  <div class="p-3 bg-muted/30 rounded-lg space-y-2">
                    <div class="flex items-center justify-between">
                      <span class="text-sm font-medium">Q{answer.id}</span>
                      <Badge variant="outline">{answer.value}/5</Badge>
                    </div>
                    <Show when={answer.question}>
                      <p class="text-sm text-muted-foreground">
                        {answer.question}
                      </p>
                    </Show>
                    <p class="text-xs text-muted-foreground/70 italic">
                      {answer.justification}
                    </p>
                  </div>
                )}
              </For>
            </CardContent>
          </Show>
        </Card>
      </div>
    </div>
  )
}

export default MBTIResults
