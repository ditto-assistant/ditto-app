import { ArrowLeft, Award } from "lucide-solid"
import { For } from "solid-js"
import PersonalityTraitProgressBar from "@/components/PersonalityTraitProgressBar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AssessmentAnswer } from "../types/assessmentTypes"
import AnswerCardViewer from "./AnswerCardViewer"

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
  const getDimensionColor = (id: string, _percentage: number) => {
    const colors = {
      d: "bg-[var(--construction-red)]",
      i: "bg-[var(--construction-gold)]",
      s: "bg-[var(--construction-green)]",
      c: "bg-[var(--construction-blue)]",
    }
    return colors[id as keyof typeof colors] || "bg-gray-500"
  }

  const getStyleColor = (id: string) => {
    const colors = {
      d: "bg-[var(--construction-red-light)] text-[var(--construction-red-text)] border-[var(--construction-red)]/20 shadow-sm",
      i: "bg-[var(--construction-gold-light)] text-[var(--construction-gold-text)] border-[var(--construction-gold)]/20 shadow-sm",
      s: "bg-[var(--construction-green-light)] text-[var(--construction-green-text)] border-[var(--construction-green)]/20 shadow-sm",
      c: "bg-[var(--construction-blue-light)] text-[var(--construction-blue-text)] border-[var(--construction-blue)]/20 shadow-sm",
    }
    return (
      colors[id as keyof typeof colors] ||
      "bg-muted text-muted-foreground border-border"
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
          <Award class="h-5 w-5 text-[var(--construction-green-text)]" />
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
                  <PersonalityTraitProgressBar
                    value={dimension.percentage}
                    label={`${dimension.name}: ${dimension.percentage}%`}
                    trackClass="h-3 bg-secondary/30 rounded-full overflow-hidden"
                    fillClass={`h-full rounded-full transition-all ${getDimensionColor(dimId, dimension.percentage)}`}
                  />
                </div>
              )}
            </For>
          </CardContent>
        </Card>

        <AnswerCardViewer answers={props.answers} />
      </div>
    </div>
  )
}

export default DISCResults
