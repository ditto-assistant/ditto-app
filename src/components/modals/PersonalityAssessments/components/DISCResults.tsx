import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { ArrowLeft, Award, ChevronLeft, ChevronRight } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AssessmentAnswer } from "../types/assessmentTypes"

interface DISCResults {
  profile_summary: string
  profile_description: string
  dimension_scores: {
    [key: string]: {
      name: string
      score: number
      percentage: number
    }
  }
  primary_style: {
    id: string
    name: string
    description: string
  }
  secondary_style: {
    id: string
    name: string
    description: string
  }
}

interface DISCResultsProps {
  results: DISCResults
  answers: AssessmentAnswer[]
  onBack: () => void
}

const DISCResults = (props: DISCResultsProps) => {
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

  const getDimensionColor = (id: string, _percentage: number) => {
    const colors = {
      d: "bg-red-500",
      i: "bg-yellow-500",
      s: "bg-green-500",
      c: "bg-blue-500",
    }
    return colors[id as keyof typeof colors] || "bg-gray-500"
  }

  const getStyleColor = (id: string) => {
    const colors = {
      d: "bg-red-100 text-red-800 border-red-200",
      i: "bg-yellow-100 text-yellow-800 border-yellow-200",
      s: "bg-green-100 text-green-800 border-green-200",
      c: "bg-blue-100 text-blue-800 border-blue-200",
    }
    return (
      colors[id as keyof typeof colors] ||
      "bg-gray-100 text-gray-800 border-gray-200"
    )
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
          <Award class="h-5 w-5 text-green-600" />
          <h2 class="text-xl font-semibold">DISC Personality Results</h2>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto space-y-6">
        {/* Profile Summary */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Your DISC Profile</CardTitle>
          </CardHeader>
          <CardContent class="space-y-4">
            <h3 class="text-xl font-semibold text-center">
              {props.results.profile_summary}
            </h3>
            <p class="text-muted-foreground leading-relaxed text-center">
              {props.results.profile_description}
            </p>
          </CardContent>
        </Card>

        {/* Primary and Secondary Styles */}
        <div class="grid md:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <div class="flex items-center gap-2">
                <Badge
                  variant="outline"
                  class={getStyleColor(props.results.primary_style.id)}
                >
                  {props.results.primary_style.id.toUpperCase()}
                </Badge>
                <CardTitle class="text-lg">Primary Style</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <h4 class="font-medium mb-2">
                {props.results.primary_style.name}
              </h4>
              <p class="text-sm text-muted-foreground">
                {props.results.primary_style.description}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div class="flex items-center gap-2">
                <Badge
                  variant="outline"
                  class={getStyleColor(props.results.secondary_style.id)}
                >
                  {props.results.secondary_style.id.toUpperCase()}
                </Badge>
                <CardTitle class="text-lg">Secondary Style</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <h4 class="font-medium mb-2">
                {props.results.secondary_style.name}
              </h4>
              <p class="text-sm text-muted-foreground">
                {props.results.secondary_style.description}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Dimension Scores */}
        <Card>
          <CardHeader>
            <CardTitle class="text-lg">Dimension Breakdown</CardTitle>
          </CardHeader>
          <CardContent class="space-y-6">
            <For each={Object.entries(props.results.dimension_scores)}>
              {([dimId, dimension]) => (
                <div class="space-y-2">
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                      <Badge variant="outline" class={getStyleColor(dimId)}>
                        {dimId.toUpperCase()}
                      </Badge>
                      <h3 class="font-medium">{dimension.name}</h3>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-sm text-muted-foreground">
                        Score: {dimension.score}
                      </span>
                      <span class="font-semibold">{dimension.percentage}%</span>
                    </div>
                  </div>
                  <div class="h-3 bg-muted rounded-full overflow-hidden">
                    <div
                      class={`h-full rounded-full transition-all ${getDimensionColor(dimId, dimension.percentage)}`}
                      style={{ width: `${dimension.percentage}%` }}
                    />
                  </div>
                </div>
              )}
            </For>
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

export default DISCResults
