import { For } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { msg, useT } from "@/i18n"
import { BigFiveResults } from "../types/assessmentTypes"

interface BigFivePentagonProps {
  results: BigFiveResults
}

export const BigFivePentagon = (props: BigFivePentagonProps) => {
  const t = useT()
  // Make dimensions a getter for reactivity
  const dimensions = () => Object.entries(props.results.dimension_scores || {})
  const size = 120
  const center = size / 2
  const radius = 35

  const getPolygonPoints = (scores: number[]) => {
    return scores
      .map((score, index) => {
        const angle = (index * 2 * Math.PI) / 5 - Math.PI / 2
        const value = (score / 5) * radius
        const x = center + value * Math.cos(angle)
        const y = center + value * Math.sin(angle)
        return `${x},${y}`
      })
      .join(" ")
  }

  const getOutlinePoints = () => {
    const points = []
    for (let i = 0; i < 5; i++) {
      const angle = (i * 2 * Math.PI) / 5 - Math.PI / 2
      const x = center + radius * Math.cos(angle)
      const y = center + radius * Math.sin(angle)
      points.push(`${x},${y}`)
    }
    return points.join(" ")
  }

  const getDimensionLabel = (key: string) => {
    const labels: { [key: string]: string } = {
      openness: "O",
      conscientiousness: "C",
      extraversion: "E",
      agreeableness: "A",
      neuroticism: "N",
    }
    return labels[key] || key.charAt(0).toUpperCase()
  }

  // Make scores a getter for reactivity
  const scores = () => dimensions().map(([_, dim]) => dim.score)

  return (
    <div class="flex flex-col items-center gap-2">
      <svg
        width={size}
        height={size}
        class="drop-shadow-sm"
        role="img"
        aria-label={t(
          msg("Big Five personality pentagon showing scores: {{scores}}"),
          {
            scores: dimensions()
              .map(([key, dim]) => `${key}: ${dim.score.toFixed(1)}`)
              .join(", "),
          }
        )}
      >
        <title>{t(msg("Big Five Personality Pentagon Chart"))}</title>

        {/* Grid lines */}
        <polygon
          points={getOutlinePoints()}
          fill="none"
          stroke="rgb(203 213 225)"
          stroke-width="1"
          class="opacity-30"
        />

        {/* Data polygon */}
        <polygon
          points={getPolygonPoints(scores())}
          fill="var(--construction-red)"
          fill-opacity="0.3"
          stroke="var(--construction-red)"
          stroke-width="2"
        />

        {/* Dimension labels */}
        <For each={dimensions()}>
          {([key, _dim], index) => {
            const angle = (index() * 2 * Math.PI) / 5 - Math.PI / 2
            const labelRadius = radius + 15
            const x = center + labelRadius * Math.cos(angle)
            const y = center + labelRadius * Math.sin(angle)

            return (
              <text
                x={x}
                y={y}
                text-anchor="middle"
                dominant-baseline="middle"
                class="text-xs font-medium fill-current"
              >
                {getDimensionLabel(key)}
              </text>
            )
          }}
        </For>

        {/* Center dot */}
        <circle cx={center} cy={center} r="2" fill="var(--construction-red)" />
      </svg>

      <div class="flex flex-wrap gap-1 justify-center text-xs">
        <For each={dimensions()}>
          {([key, dim]) => (
            <Badge variant="outline" class="text-xs px-1.5 py-0.5">
              {getDimensionLabel(key)}: {dim.score.toFixed(1)}
            </Badge>
          )}
        </For>
      </div>
    </div>
  )
}
