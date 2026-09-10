import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { ChevronLeft, ChevronRight } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { T, Var } from "@/i18n"
import { AssessmentAnswer } from "../types/assessmentTypes"

interface AnswerCardViewerProps {
  answers: AssessmentAnswer[]
}

const AnswerCardViewer = (props: AnswerCardViewerProps) => {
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

  return (
    <Show when={totalAnswers() > 0}>
      <Card>
        <CardHeader>
          <div class="flex items-center justify-between">
            <CardTitle class="text-lg">
              <T>How Ditto Answered</T>
            </CardTitle>
            <span class="text-sm text-muted-foreground">
              {currentAnswerIndex() + 1} / {totalAnswers()}
            </span>
          </div>
        </CardHeader>
        <CardContent class="space-y-4">
          {/* Answer Card */}
          <Show when={currentAnswer()}>
            <div class="p-4 bg-muted/30 rounded-lg space-y-3 h-[250px] overflow-y-auto">
              <div class="flex items-center justify-between">
                <span class="text-sm font-medium text-muted-foreground">
                  <T>
                    Question <Var>{currentAnswer()!.id}</Var>
                  </T>
                </span>
                <Badge variant="outline" class="text-base px-3">
                  {currentAnswer()!.value}/5
                </Badge>
              </div>
              <Show when={currentAnswer()!.question}>
                <p class="text-sm font-medium">{currentAnswer()!.question}</p>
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
              <T>Previous</T>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={goToNext}
              disabled={currentAnswerIndex() >= totalAnswers() - 1}
              class="flex-1"
            >
              <T>Next</T>
              <ChevronRight class="h-4 w-4 ml-1" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </Show>
  )
}

export default AnswerCardViewer
