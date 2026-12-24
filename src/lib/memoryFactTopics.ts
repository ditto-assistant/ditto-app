import type { MemoryFactTopic } from "@/api/memoryFacts"

export const MEMORY_FACT_TOPICS: MemoryFactTopic[] = [
  { key: "name", label: "Names", multiple: false },
  { key: "home", label: "Home", multiple: false },
  { key: "employer", label: "Work", multiple: false },
  { key: "occupation", label: "Role", multiple: false },
  { key: "birthday", label: "Birthdays", multiple: false },
  { key: "pronouns", label: "Pronouns", multiple: false },
  { key: "language", label: "Language", multiple: false },
  { key: "diet", label: "Diet", multiple: false },
  { key: "relationship_status", label: "Relationship", multiple: false },
  { key: "preference", label: "Preferences", multiple: false },
  { key: "health", label: "Health", multiple: true },
  { key: "hobby", label: "Hobbies", multiple: true },
]
