// Workflow templates live in the backend catalog
// (pkg/services/workflowtemplates, served at GET /workflow-templates) — the
// single source for the gallery, the editor's picker and the chat. What stays
// here is the authoring guidance shown next to the editor.

// Short, high-value guidance shown on the New Recipe page.
export const RECIPE_TIPS: string[] = [
  "Prefer script steps — they're deterministic and free per run. Use an AI step only when a step needs real reasoning (summarize, judge, write).",
  "Plan once, reason once: gather everything in ONE script step (search, read links, recall memory, call your apps), let ONE AI step think, then ONE script step save and deliver.",
  "When one lookup depends on another (a meeting's attendees → what you know about them), do both in the same script — code resolves the dependency for free; a model call doesn't need to.",
  "A second AI step is fine when it does different work — a critic that judges a draft, a branch, a separate job. It's waste when it only re-summarizes or forwards a prompt.",
  "Thread data with output keys: name a step's result, then read it later as context.<key> in a script (or it's appended to an AI goal).",
  "Keep each AI goal narrow and ask for structured output so the next script can consume it cleanly.",
  "Pin a cheaper model per AI step when the reasoning is light; the per-step cost updates live as you choose.",
  "Script steps are real JavaScript: filter, sort, group, and count with array methods, compute ages and thresholds with Date and Math, and early-return a clear message when nothing qualifies — the run stays free and the output honest.",
  'Gate a step with "Run only if": compare a prior output key (dotted paths like gathered.count reach into objects) and either skip just that step or stop the whole run gracefully.',
  'Timestamp saved artifact paths (e.g. "notes/digest-" + new Date().toISOString().slice(0,10) + ".md") — a fixed path fails to save on the second run, so recurring workflows need a unique filename each run.',
]
