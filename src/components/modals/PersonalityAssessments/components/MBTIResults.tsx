import { ArrowLeft, User } from "lucide-solid"
import { For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { AssessmentAnswer } from "../types/assessmentTypes"
import AnswerCardViewer from "./AnswerCardViewer"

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
  onBack?: () => void
  embedded?: boolean
}

const MBTIResults = (props: MBTIResultsProps) => {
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
        return "bg-[var(--construction-blue-light)] text-[var(--construction-blue-text)] border-[var(--construction-blue)]/20 shadow-sm"
      case "i":
      case "n":
      case "f":
      case "p":
        return "bg-[var(--construction-purple-light)] text-[var(--construction-purple-text)] border-[var(--construction-purple)]/20 shadow-sm"
      default:
        return "bg-muted text-muted-foreground border-border"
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
      return "bg-[var(--construction-green-light)] text-[var(--construction-green-text)] border-[var(--construction-green)]/20 shadow-sm"
    if (diplomats.includes(typePattern))
      return "bg-[var(--construction-purple-light)] text-[var(--construction-purple-text)] border-[var(--construction-purple)]/20 shadow-sm"
    if (sentinels.includes(typePattern))
      return "bg-[var(--construction-blue-light)] text-[var(--construction-blue-text)] border-[var(--construction-blue)]/20 shadow-sm"
    if (explorers.includes(typePattern))
      return "bg-[var(--construction-gold-light)] text-[var(--construction-gold)] border-[var(--construction-gold)]/20 shadow-sm"

    return "bg-muted text-muted-foreground border-border"
  }

  return (
    <div
      class={cn(
        "flex flex-col bg-background text-foreground",
        props.embedded ? "p-0 bg-transparent" : "h-full p-4"
      )}
    >
      <div
        class={cn("flex items-center gap-4", props.embedded ? "mb-4" : "mb-6")}
      >
        <Show when={props.onBack}>
          <Button
            variant="outline"
            onClick={props.onBack}
            class="flex items-center gap-2"
          >
            <ArrowLeft class="h-4 w-4" />
            Back
          </Button>
        </Show>
        <div class="flex items-center gap-2">
          <User class="h-5 w-5 text-[var(--construction-purple-text)]" />
          <h2
            class={cn("font-semibold", props.embedded ? "text-lg" : "text-xl")}
          >
            MBTI Personality Results
          </h2>
        </div>
      </div>

      <div
        class={cn(
          "flex-1",
          props.embedded
            ? "space-y-3 overflow-visible"
            : "overflow-y-auto space-y-6"
        )}
      >
        {/* Personality Type */}
        <Card class={cn(props.embedded && "bg-secondary/20 shadow-none")}>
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
        <Card class={cn(props.embedded && "bg-secondary/20 shadow-none")}>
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
                      class="h-full bg-[var(--construction-purple)] rounded-full transition-all"
                      style={{ width: `${details.strength}%` }}
                    />
                  </div>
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

export default MBTIResults
