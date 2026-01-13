import type { PersonalityAssessment } from "@/components/modals/PersonalityAssessments/types/assessmentTypes"

/**
 * Get the most recent assessment for each type
 */
export function getLatestAssessments(
  assessments: PersonalityAssessment[]
): Record<string, PersonalityAssessment> {
  const latest: Record<string, PersonalityAssessment> = {}

  assessments.forEach((assessment) => {
    const existing = latest[assessment.assessment_id]
    if (
      !existing ||
      (assessment.completed_at &&
        (!existing.completed_at ||
          assessment.completed_at > existing.completed_at))
    ) {
      latest[assessment.assessment_id] = assessment
    }
  })

  return latest
}

/**
 * Get comprehensive personality data formatted for AI context
 */
export function formatPersonalitySummary(
  assessments: PersonalityAssessment[]
): string {
  const latest = getLatestAssessments(assessments)
  const assessmentTypes = Object.keys(latest)

  if (assessmentTypes.length === 0) {
    return ""
  }

  const assessmentSections: string[] = []

  assessmentTypes.forEach((assessmentId) => {
    const assessment = latest[assessmentId]

    if (!assessment.results || !assessment.completed) {
      return
    }

    const assessmentData = formatAssessmentForAI(
      assessmentId,
      assessment.results
    )
    if (assessmentData) {
      assessmentSections.push(assessmentData)
    }
  })

  return assessmentSections.join("\n\n")
}

function formatAssessmentForAI(assessmentId: string, results: any): string {
  try {
    switch (assessmentId) {
      case "big-five":
        return formatBigFiveForAI(results)
      case "mbti":
        return formatMBTIForAI(results)
      case "disc":
        return formatDISCForAI(results)
      default:
        return `${assessmentId.toUpperCase()} Assessment:\n${JSON.stringify(results, null, 2)}`
    }
  } catch (error) {
    console.error(`Error formatting ${assessmentId} for AI:`, error)
    return ""
  }
}

function formatBigFiveForAI(results: any): string {
  let output = "BIG FIVE PERSONALITY ASSESSMENT:\n"

  if (results.summary) {
    output += `Summary: ${results.summary}\n`
  }

  if (results.dimension_scores) {
    output += "Trait Scores:\n"
    Object.entries(results.dimension_scores).forEach(
      ([trait, data]: [string, any]) => {
        if (data && typeof data === "object") {
          const score = data.score || data.value || data.percentage
          const description = data.description || data.summary
          output += `  - ${trait.charAt(0).toUpperCase() + trait.slice(1)}: ${score}${typeof score === "number" && score <= 1 ? "%" : ""}`
          if (description) output += ` - ${description}`
          output += "\n"
        }
      }
    )
  }

  if (results.descriptions && Array.isArray(results.descriptions)) {
    output += "Detailed Descriptions:\n"
    results.descriptions.forEach((desc: string, index: number) => {
      output += `  ${index + 1}. ${desc}\n`
    })
  }

  return output.trim()
}

function formatMBTIForAI(results: any): string {
  let output = "MBTI PERSONALITY ASSESSMENT:\n"

  if (results.personality_type) {
    output += `Type: ${results.personality_type}\n`
  }

  if (results.type_description) {
    output += `Description: ${results.type_description}\n`
  }

  if (results.dimension_details) {
    output += "Dimension Breakdown:\n"
    Object.entries(results.dimension_details).forEach(
      ([dimension, data]: [string, any]) => {
        if (data && typeof data === "object") {
          const preference = data.preference || data.type
          const strength = data.strength || data.score
          output += `  - ${dimension}: ${preference}`
          if (strength) output += ` (strength: ${strength})`
          output += "\n"
        }
      }
    )
  }

  return output.trim()
}

function formatDISCForAI(results: any): string {
  let output = "DISC PERSONALITY ASSESSMENT:\n"

  if (results.profile_summary) {
    output += `Profile: ${results.profile_summary}\n`
  }

  if (results.profile_description) {
    output += `Description: ${results.profile_description}\n`
  }

  if (results.primary_style) {
    output += `Primary Style: ${results.primary_style.name || results.primary_style.style}`
    if (results.primary_style.description) {
      output += ` - ${results.primary_style.description}`
    }
    output += "\n"
  }

  if (results.secondary_style) {
    output += `Secondary Style: ${results.secondary_style.name || results.secondary_style.style}`
    if (results.secondary_style.description) {
      output += ` - ${results.secondary_style.description}`
    }
    output += "\n"
  }

  if (results.dimension_scores) {
    output += "DISC Scores:\n"
    Object.entries(results.dimension_scores).forEach(
      ([dimension, scoreData]: [string, any]) => {
        let scoreValue = scoreData

        if (typeof scoreData === "object" && scoreData !== null) {
          scoreValue =
            scoreData.score ||
            scoreData.value ||
            scoreData.percentage ||
            scoreData.raw_score ||
            "N/A"
        }

        if (typeof scoreValue === "number") {
          if (scoreValue <= 1) {
            scoreValue = Math.round(scoreValue * 100) + "%"
          } else {
            scoreValue = Math.round(scoreValue) + "%"
          }
        }

        output += `  - ${dimension.toUpperCase()}: ${scoreValue}\n`
      }
    )
  }

  return output.trim()
}
