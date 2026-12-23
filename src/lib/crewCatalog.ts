// Versioned with landing-astro. Only fixed catalog entries may reach the composer.
export const jobs = {
  sales: {
    label: "Follow up with leads",
    team: ["Research", "Sales"],
    outcomes: [
      [
        "Draft personal follow-ups",
        "Find the last promise in each thread.",
        "Draft a reply with the next step and date.",
      ],
      [
        "Find deals going quiet",
        "Check the last exchange with each lead.",
        "Rank stalled deals and suggest a next move.",
      ],
      [
        "Prepare my next call",
        "Find open commitments and objections.",
        "Build a call agenda with one clear ask.",
      ],
    ],
  },
  support: {
    label: "Help customers",
    team: ["Support", "Product"],
    outcomes: [
      [
        "Draft accurate replies",
        "Group unanswered customer questions.",
        "Draft replies backed by verified product details.",
      ],
      [
        "Surface urgent issues",
        "Find blocked customers and their symptoms.",
        "Prioritize by impact and flag missing details.",
      ],
      [
        "Spot recurring requests",
        "Group similar requests with examples.",
        "Summarize the most requested improvements.",
      ],
    ],
  },
  billing: {
    label: "Chase unpaid invoices",
    team: ["Bookkeeping", "Sales"],
    outcomes: [
      [
        "Prepare gentle reminders",
        "Identify invoices past their due date.",
        "Draft reminders pending payment verification.",
      ],
      [
        "Find payment discrepancies",
        "Compare invoice amounts with receipts.",
        "List discrepancies to verify before contact.",
      ],
      [
        "Plan collections this week",
        "Group invoices by due date.",
        "Suggest a follow-up order and flag disputed items.",
      ],
    ],
  },
  code: {
    label: "Ship software",
    team: ["Engineering", "Review"],
    outcomes: [
      [
        "Unblock pull requests",
        "Find open reviews and failing checks.",
        "List blockers with a suggested fix for each.",
      ],
      [
        "Plan the next release",
        "Collect merged changes and open issues.",
        "Draft a release checklist with unresolved risks.",
      ],
      [
        "Triage bugs",
        "Group reports by symptom and impact.",
        "Propose reproduction steps and tests.",
      ],
    ],
  },
  daily: {
    label: "Organize my day",
    team: ["Research", "Planning"],
    outcomes: [
      [
        "Give me a morning brief",
        "Find commitments and deadlines.",
        "Rank the top three priorities for today.",
      ],
      [
        "Prepare for meetings",
        "Collect decisions from previous conversations.",
        "Draft agendas with open questions.",
      ],
      [
        "Catch missed messages",
        "Find unanswered requests addressed to me.",
        "Draft a short response to each.",
      ],
    ],
  },
} as const
export const apps = {
  g: "Gmail",
  s: "Slack",
  m: "Google Messages",
  c: "Google Calendar",
  h: "GitHub",
  n: "Notion",
} as const
export const modes = {
  once: "Run once for review",
  daily: "Every weekday morning",
  weekly: "Every Monday morning",
} as const
