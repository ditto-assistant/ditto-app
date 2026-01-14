import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { ArrowLeft, ChevronLeft, ChevronRight, User } from "lucide-solid"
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

export default MBTIResults
