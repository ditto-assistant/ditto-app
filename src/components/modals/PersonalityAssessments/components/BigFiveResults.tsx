import { ArrowLeft, ChevronDown, TrendingUp } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AssessmentAnswer } from "../types/assessmentTypes"

interface BigFiveResults {
  dimension_scores: {
    [key: string]: {
      name: string
      score: number
      level: string
    }
  }
  summary: string
  descriptions: string[]
}

interface BigFiveResultsProps {
  results: BigFiveResults
  answers: AssessmentAnswer[]
  onBack: () => void
}

const BigFiveResults = (props: BigFiveResultsProps) => {
  const [showAnswers, setShowAnswers] = createSignal(false)

  const getDimensionColor = (level: string) => {
    switch (level.toLowerCase()) {
      case "low":
        return "bg-red-100 text-red-800 border-red-200"
      case "moderate":
        return "bg-yellow-100 text-yellow-800 border-yellow-200"
      case "high":
        return "bg-green-100 text-green-800 border-green-200"
      default:
        return "bg-gray-100 text-gray-800 border-gray-200"
    }
  }

  const getProgressColor = (level: string) => {
    switch (level.toLowerCase()) {
      case "low":
        return "bg-red-500"
      case "moderate":
        return "bg-yellow-500"
      case "high":
        return "bg-green-500"
      default:
        return "bg-gray-500"
    }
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
          <TrendingUp class="h-5 w-5 text-blue-600" />
          <h2 class="text-xl font-semibold">Big Five Personality Results</h2>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto space-y-6">
        {/* Summary */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Personality Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <p class="text-muted-foreground leading-relaxed">
              {props.results.summary}
            </p>
          </CardContent>
        </Card>

        {/* Dimension Scores */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Dimension Scores</CardTitle>
          </CardHeader>
          <CardContent class="space-y-6">
            <For each={Object.entries(props.results.dimension_scores)}>
              {([dimensionId, dimension]) => (
                <div class="space-y-2">
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                      <h3 class="font-medium">{dimension.name}</h3>
                      <Badge
                        variant="outline"
                        class={getDimensionColor(dimension.level)}
                      >
                        {dimension.level}
                      </Badge>
                    </div>
                    <span class="font-semibold text-lg">
                      {dimension.score}/5.0
                    </span>
                  </div>
                  <div class="h-3 bg-muted rounded-full overflow-hidden">
                    <div
                      class={`h-full rounded-full transition-all ${getProgressColor(dimension.level)}`}
                      style={{ width: `${(dimension.score / 5) * 100}%` }}
                    />
                  </div>
                </div>
              )}
            </For>
          </CardContent>
        </Card>

        {/* Detailed Descriptions */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Detailed Analysis</CardTitle>
          </CardHeader>
          <CardContent>
            <div class="space-y-3">
              <For each={props.results.descriptions}>
                {(description) => (
                  <div class="p-3 bg-muted/50 rounded-lg border-l-4 border-l-blue-500">
                    <p class="text-sm leading-relaxed">{description}</p>
                  </div>
                )}
              </For>
            </div>
          </CardContent>
        </Card>

        {/* AI Answers Summary */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Assessment Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <div class="grid grid-cols-2 gap-4 text-center">
              <div class="p-4 bg-muted/30 rounded-lg">
                <div class="text-2xl font-bold text-blue-600">
                  {(props.answers || []).length}
                </div>
                <div class="text-sm text-muted-foreground">
                  Questions Answered
                </div>
              </div>
              <div class="p-4 bg-muted/30 rounded-lg">
                <div class="text-2xl font-bold text-purple-600">
                  {Object.keys(props.results.dimension_scores).length}
                </div>
                <div class="text-sm text-muted-foreground">
                  Personality Dimensions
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

export default BigFiveResults
