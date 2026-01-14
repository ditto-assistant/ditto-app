import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { ArrowLeft, ChevronLeft, ChevronRight, TrendingUp } from "lucide-solid"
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
  const [currentAnswerIndex, setCurrentAnswerIndex] = createSignal(0)

  const answers = () => props.answers || []
  const currentAnswer = () => answers()[currentAnswerIndex()]
  const totalAnswers = () => answers().length

  const goToPrevious = () => {
    setCurrentAnswerIndex((i) => Math.max(0, i - 1))
  }

  const goToNext = () => {
    setCurrentAnswerIndex((i) => Math.min(totalAnswers() - 1, i + 1))
  }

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

        {/* How Ditto Answered - Card Style */}
        <Show when={totalAnswers() > 0}>
          <Card>
            <CardHeader>
              <div class="flex items-center justify-between">
                <CardTitle class="text-lg">How Ditto Answered</CardTitle>
                <span class="text-sm text-muted-foreground">
                  {currentAnswerIndex() + 1} / {totalAnswers()}
                </span>
              </div>
            </CardHeader>
            <CardContent class="space-y-4">
              {/* Answer Card */}
              <Show when={currentAnswer()}>
                <div class="p-4 bg-muted/30 rounded-lg space-y-3 min-h-[140px]">
                  <div class="flex items-center justify-between">
                    <span class="text-sm font-medium text-muted-foreground">
                      Question {currentAnswer()!.id}
                    </span>
                    <Badge variant="outline" class="text-base px-3">
                      {currentAnswer()!.value}/5
                    </Badge>
                  </div>
                  <Show when={currentAnswer()!.question}>
                    <p class="text-sm font-medium">
                      {currentAnswer()!.question}
                    </p>
                  </Show>
                  <p class="text-sm text-muted-foreground italic">
                    {currentAnswer()!.justification}
                  </p>
                </div>
              </Show>

              {/* Slider */}
              <div class="px-2">
                <SliderPrimitive
                  value={[currentAnswerIndex()]}
                  minValue={0}
                  maxValue={Math.max(0, totalAnswers() - 1)}
                  step={1}
                  onChange={(value) => setCurrentAnswerIndex(value[0])}
                  class="relative flex w-full touch-none items-center select-none"
                >
                  <SliderPrimitive.Track class="bg-muted relative grow overflow-hidden rounded-full h-3 w-full">
                    <SliderPrimitive.Fill class="bg-primary absolute h-full" />
                  </SliderPrimitive.Track>
                  <SliderPrimitive.Thumb class="border-primary bg-background ring-ring/50 block size-7 shrink-0 rounded-full border-2 shadow-md transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden" />
                </SliderPrimitive>
              </div>

              {/* Navigation Buttons */}
              <div class="flex justify-between gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={goToPrevious}
                  disabled={currentAnswerIndex() === 0}
                  class="flex-1"
                >
                  <ChevronLeft class="h-4 w-4 mr-1" />
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={goToNext}
                  disabled={currentAnswerIndex() >= totalAnswers() - 1}
                  class="flex-1"
                >
                  Next
                  <ChevronRight class="h-4 w-4 ml-1" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </Show>
      </div>
    </div>
  )
}

export default BigFiveResults
