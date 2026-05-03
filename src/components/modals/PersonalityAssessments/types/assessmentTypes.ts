// Big Five personality assessment types
export interface BigFiveResults {
  dimension_scores: {
    [key: string]: {
      name: string
      score: number
      level: string
      description?: string
      percentile?: number
    }
  }
  summary: string
  descriptions: string[]
}

// MBTI personality assessment types
export interface MBTIResults {
  personality_type: string
  type_description: string
  dimension_details: {
    [key: string]: {
      preference: string
      strength: number
    }
  }
}

// DISC personality assessment types
export interface DISCResults {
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

// Union type for all assessment results
export type AssessmentResults = BigFiveResults | MBTIResults | DISCResults

// Individual assessment answer
export interface AssessmentAnswer {
  id: number
  value: number // 1-5 scale
  justification: string
  question: string // The question text
}

// Assessment answers as sorted array
export type AssessmentAnswers = AssessmentAnswer[]

export interface PersonalityDeltaChange {
  key: string
  label: string
  current: number
  previous: number
  delta: number
}

export interface PersonalityDelta {
  summary: string
  changes: PersonalityDeltaChange[]
}

export interface PersonalityAssessmentHistoryEntry {
  assessmentId: string
  sessionId: string
  runId?: string
  runStatus?: string
  messageCount?: number
  completedAt?: string
  startedAt?: string
  updatedAt?: string
  delta?: PersonalityDelta
}

// Main personality assessment interface
export interface PersonalityAssessment {
  assessment_id: string
  session_id: string
  run_id?: string
  name: string
  description: string
  insight_summary?: string
  insights?: string[]
  delta?: PersonalityDelta
  completed_at: string | null
  results: AssessmentResults
  answers: AssessmentAnswers
  questions_answered: number
  started_at: number
  completed: boolean
}
