import { ArrowLeft, TrendingUp } from "lucide-solid"
import { For } from "solid-js"
import PersonalityTraitProgressBar from "@/components/PersonalityTraitProgressBar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AssessmentAnswer } from "../types/assessmentTypes"
import AnswerCardViewer from "./AnswerCardViewer"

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
  const getDimensionColor = (level: string) => {
    switch (level.toLowerCase()) {
      case "low":
        return "bg-[var(--construction-red-light)] text-[var(--construction-red-text)] border-[var(--construction-red)]/20 shadow-sm"
      case "moderate":
        return "bg-[var(--construction-gold-light)] text-[var(--construction-gold-text)] border-[var(--construction-gold)]/20 shadow-sm"
      case "high":
        return "bg-[var(--construction-green-light)] text-[var(--construction-green-text)] border-[var(--construction-green)]/20 shadow-sm"
      default:
        return "bg-muted text-muted-foreground border-border"
    }
  }

  const getProgressColor = (level: string) => {
    switch (level.toLowerCase()) {
      case "low":
        return "bg-[var(--construction-red)]"
      case "moderate":
        return "bg-[var(--construction-gold)]"
      case "high":
        return "bg-[var(--construction-green)]"
      default:
        return "bg-[var(--primary)]"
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
          <TrendingUp class="h-5 w-5 text-[var(--construction-red-text)]" />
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
              {([_dimensionId, dimension]) => (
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
                  <PersonalityTraitProgressBar
                    value={dimension.score}
                    min={1}
                    max={5}
                    label={`${dimension.name}: ${dimension.score.toFixed(1)} out of 5`}
                    trackClass="h-3 bg-muted rounded-full overflow-hidden"
                    fillClass={`h-full rounded-full transition-all ${getProgressColor(dimension.level)}`}
                    widthPercent={(dimension.score / 5) * 100}
                  />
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
                  <div class="p-4 bg-secondary/30 rounded-xl border border-border">
                    <p class="text-sm leading-relaxed text-foreground/90">
                      {description}
                    </p>
                  </div>
                )}
              </For>
            </div>
          </CardContent>
        </Card>

        <AnswerCardViewer answers={props.answers} />
      </div>
    </div>
  )
}

export default BigFiveResults
