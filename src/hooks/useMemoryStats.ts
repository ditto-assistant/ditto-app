import { Subject } from "@/types/common"
import { useTopSubjects } from "./useTopSubjects"

export interface MemoryStats {
  topSubjects: Subject[]
  loading: boolean
  error: string | null
}

/**
 * Memory stats hook that derives from useTopSubjects.
 * Returns the top 15 subjects for AI context.
 *
 * @param _limit - Deprecated, kept for backwards compatibility. Always uses 15.
 */
export function createMemoryStats(_limit: number = 15): MemoryStats {
  const topSubjectsQuery = useTopSubjects()

  // Use getters to preserve SolidJS reactivity - NEVER destructure this return value
  return {
    get topSubjects() {
      return topSubjectsQuery.topSubjects()
    },
    get loading() {
      return topSubjectsQuery.isLoading()
    },
    get error() {
      return topSubjectsQuery.error()
    },
  }
}

/**
 * Converts top subjects array to a formatted string for AI prompts.
 * Only formats the subjects list, all header content is handled in the backend template.
 *
 * @param topSubjects - Array of top subjects
 * @returns Formatted string of top subjects or empty string if none
 */
export const stringifyTopSubjects = (topSubjects: Subject[]): string => {
  if (topSubjects.length === 0) {
    return ""
  }

  let section = ""

  topSubjects.forEach((subject, index) => {
    const subjectLine = `${index + 1}. **${subject.subjectText}** (${subject.pairCount} conversation${subject.pairCount === 1 ? "" : "s"})`

    // Add description if available
    if (subject.description && subject.description.trim()) {
      section += `\n${subjectLine}\n   - ${subject.description}`
    } else {
      section += `\n${subjectLine}`
    }
  })

  return section
}
