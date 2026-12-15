// Shared preset order with the Crew world on the landing page.
export const crewLooks = [
  { color: "tide", shape: "round" },
  { color: "sky", shape: "drop" },
  { color: "amber", shape: "squircle" },
  { color: "violet", shape: "wide" },
  { color: "signal", shape: "tall" },
  { color: "silver", shape: "round" },
] as const

// Ditto coordinates the two outcome specialists and a final check.
export const finalRole = {
  sales: [
    "Follow-up",
    "Flag leads still waiting for a reply and suggest when to check in.",
  ],
  support: [
    "Triage",
    "Flag unresolved customer issues and suggest who should take them.",
  ],
  billing: [
    "Accounts",
    "Separate disputed balances from invoices ready for follow-up.",
  ],
  code: [
    "Testing",
    "Outline checks for regressions and call out anything unverified.",
  ],
  daily: [
    "Reminders",
    "List time-sensitive commitments and suggest reminders.",
  ],
} as const
