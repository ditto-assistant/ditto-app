import {
  type HomeMemorySearch,
  searchHomeMemories,
} from "@/api/homeMemorySearch"
import type { User } from "firebase/auth"
import { requestDocumentAssistant } from "@/api/documentAssistant"
import { getHomeCalendarAccounts, requestHomeData } from "@/api/homeData"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  explicitlyRequestsHomeForecast,
  HOME_READS_SYSTEM_PROMPT,
  type HomeCalendarDataset,
  type HomeDataset,
  likelyHomeCalendarRequest,
  likelyHomeStatisticsRequest,
  parseHomeReadPlan,
  referencesPreviousHomeView,
  resolveHomeRead,
} from "@/lib/homeDataRequests"
import {
  buildHomePanelsPrompt,
  HOME_PANELS_SYSTEM_PROMPT,
  type HomeMessage,
  type HomePanelsResult,
  HomePanelsValidationError,
  type HomePlan,
  type HomeSource,
  HomeSourcesSchema,
  parseHomePlan,
} from "@/lib/homePanels"

/** Temporary transport reuse: /v1/prompt has no chat tools or source writes. */
export async function requestHomePanels(input: {
  user: User
  sources: HomeSource[]
  previousPlan: HomePlan | null
  messages: HomeMessage[]
  instruction: string
  signal: AbortSignal
  graphId?: string
  timezone?: string
}): Promise<HomePanelsResult> {
  // Resolve against the exact snapshot sent, even if a caller updates its array.
  let sources = HomeSourcesSchema.parse(input.sources)
  // Validate the bounded request before any metadata, model, or data call.
  buildHomePanelsPrompt({ ...input, sources, previousPlan: null })
  const backendURL = getAPIBaseURL()
  const graphId = input.graphId ?? ""
  const timezone =
    input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"
  const now = new Date()
  const checkCurrent = () => {
    input.signal.throwIfAborted()
    if (getAPIBaseURL() !== backendURL)
      throw new DOMException("Backend changed", "AbortError")
  }
  const infer = async (systemPrompt: string, prompt: string) => {
    checkCurrent()
    const output = await requestDocumentAssistant({
      user: input.user,
      systemPrompt,
      prompt,
      signal: input.signal,
    })
    checkCurrent()
    return output
  }
  const photoResult = async (query: string): Promise<HomePanelsResult> => {
    try {
      const search = await searchHomeMemories({
        user: input.user,
        graphId,
        query,
        media: "images",
        backendURL,
        signal: input.signal,
      })
      checkCurrent()
      return {
        message: search.sources.length
          ? "Here are photos from matching memories."
          : "I found no photo attachments in the matching memories. Try another name or a shorter description.",
        filter: null,
        panels: search.sources.length
          ? [
              {
                id: "memory-photos",
                title: "Your photos",
                layout: "gallery",
                sourceIds: search.sources.map((source) => source.id),
              },
            ]
          : [],
        memorySearch: search,
        datasets: [],
        requests: [],
      }
    } catch {
      checkCurrent()
      return {
        message:
          "I couldn't load the photo search just now. Please try again; this does not mean your photos are missing.",
        filter: null,
        panels: [],
        datasets: [],
        requests: [],
      }
    }
  }
  // A simple retrieval command needs neither Calendar metadata nor model layout.
  // Other phrasing still goes through the planner below.
  const photoQuery = input.instruction
    .trim()
    .match(
      /^(?:(?:please\s+)?(?:show(?:\s+me)?|find(?:\s+me)?|search\s+for|pull\s+up)\s+)?(?:my\s+|some\s+)?(?:photos?|pictures?|images?)\s+of\s+(.+?)[.!?]*$/i
    )?.[1]
  if (photoQuery && photoQuery.length <= 300) return photoResult(photoQuery)
  const followup = referencesPreviousHomeView(input.instruction)
  const previousDatasets: HomeDataset[] =
    followup && input.previousPlan && "datasets" in input.previousPlan
      ? (input.previousPlan as HomePanelsResult).datasets
      : []
  const calendarIntent = likelyHomeCalendarRequest(input.instruction)
  const explicitDataIntent =
    calendarIntent ||
    likelyHomeStatisticsRequest(input.instruction) ||
    explicitlyRequestsHomeForecast(input.instruction)
  let dataIntent = explicitDataIntent || previousDatasets.length > 0
  const datasets: HomeDataset[] = []
  let memorySearch: HomeMemorySearch | undefined
  {
    // Every question gets a read plan; keyword guesses must not prevent retrieval.
    let accounts: Awaited<ReturnType<typeof getHomeCalendarAccounts>> = []
    if (
      !graphId ||
      graphId === "main" ||
      graphId === `user_memories_${input.user.uid}`
    ) {
      try {
        accounts = await getHomeCalendarAccounts({
          user: input.user,
          signal: input.signal,
          backendURL,
        })
      } catch {
        checkCurrent()
      }
    }
    const readPrompt = JSON.stringify({
      now: now.toISOString(),
      timezone,
      instruction: input.instruction,
      accounts: accounts.map(({ id, email, nickname, primary, selected }) => ({
        id,
        email,
        nickname,
        primary,
        selected,
      })),
      calendars: previousDatasets
        .filter(
          (dataset): dataset is HomeCalendarDataset =>
            dataset.kind === "calendar" && dataset.status === "ready"
        )
        .map((dataset) => ({
          id: dataset.calendarId,
          accountId: dataset.accountId,
        })),
      previousRequests: previousDatasets.map((dataset) => dataset.request),
      conversation: input.messages
        .slice(-8)
        .map(({ role, content }) => ({ role, content })),
    })
    let planned: ReturnType<typeof parseHomeReadPlan>
    const initialReadPlan = await infer(HOME_READS_SYSTEM_PROMPT, readPrompt)
    try {
      planned = parseHomeReadPlan(initialReadPlan, input.instruction)
    } catch {
      checkCurrent()
      // One bounded repair before any data read. Never relax the schema or
      // silently substitute a different window when the model invents a preset.
      const repairedReadPlan = await infer(
        `${HOME_READS_SYSTEM_PROMPT}\nYour previous plan failed validation. Re-plan the original request using only the exact schema. Never invent a range preset: for the last N days use range {"pastDays":N}. Every forecast MUST use bucket day and exactly one historical memory_stats read with forecastPeriod or forecastDays. If the request cannot be represented, return focus clarify with reads [].`,
        readPrompt
      )
      try {
        planned = parseHomeReadPlan(repairedReadPlan, input.instruction)
      } catch {
        throw new HomePanelsValidationError("response_invalid", "read_plan")
      }
    }
    if (
      planned.focus === "clarify" ||
      (planned.focus !== "data" && explicitDataIntent && !planned.searchQuery)
    ) {
      // A data question never falls through to unrelated previous/source panels.
      return {
        message: explicitlyRequestsHomeForecast(input.instruction)
          ? "Home can project recorded-memory counts from recent history. It cannot predict future life events. Please specify the memory-count forecast you want."
          : "Please specify the Calendar question or recorded-memory count and time window you want to see.",
        filter: null,
        panels: [],
        datasets: [],
        requests: [],
      }
    }
    const photoIntent =
      /\b(photos?|photographs?|pictures?|images?|pics|snapshots?)\b/i.test(
        input.instruction
      )
    const photoFollowup =
      followup &&
      input.previousPlan &&
      "memorySearch" in input.previousPlan &&
      (input.previousPlan as HomePanelsResult).memorySearch?.media === "images"
    if (
      planned.searchMedia === "images" &&
      planned.searchQuery &&
      (photoIntent || photoFollowup)
    )
      return photoResult(planned.searchQuery)
    dataIntent = planned.focus === "data"
    if (planned.searchQuery) {
      try {
        memorySearch = await searchHomeMemories({
          user: input.user,
          graphId,
          query: planned.searchQuery,
          backendURL,
          signal: input.signal,
        })
        checkCurrent()
        // Historical answers must cite retrieved evidence, not infer relevance
        // from unrelated recent Home titles.
        sources = memorySearch.sources
        if (!sources.length)
          return {
            message:
              "The memory search returned no matches for this question. Try a person's name or a shorter topic.",
            filter: null,
            panels: [],
            datasets: [],
            requests: [],
            memorySearch,
          }
      } catch {
        checkCurrent()
        return {
          message:
            "I couldn't search your memories just now. Please try again; this does not mean there are no matches.",
          filter: null,
          panels: [],
          datasets: [],
          requests: [],
        }
      }
    }
    for (const read of dataIntent ? planned.reads : []) {
      checkCurrent()
      if (
        read.kind === "calendar" &&
        read.calendarName &&
        !input.instruction
          .toLocaleLowerCase()
          .includes(read.calendarName.toLocaleLowerCase()) &&
        !previousDatasets.some(
          (dataset) =>
            dataset.kind === "calendar" &&
            dataset.status === "ready" &&
            dataset.request.kind === "calendar" &&
            dataset.request.calendarName?.toLocaleLowerCase() ===
              read.calendarName?.toLocaleLowerCase()
        )
      )
        throw new HomePanelsValidationError(
          "response_invalid",
          "unrequested_calendar_name"
        )
      if (
        read.kind === "calendar" &&
        read.accountId &&
        !accounts.some((account) => account.id === read.accountId) &&
        !previousDatasets.some(
          (dataset) =>
            dataset.kind === "calendar" &&
            dataset.status === "ready" &&
            dataset.accountId === read.accountId
        )
      )
        throw new HomePanelsValidationError(
          "response_invalid",
          "unknown_account"
        )
      if (
        read.kind === "calendar" &&
        read.calendarId &&
        !previousDatasets.some(
          (dataset) =>
            dataset.kind === "calendar" &&
            dataset.status === "ready" &&
            dataset.calendarId === read.calendarId
        )
      )
        throw new HomePanelsValidationError(
          "response_invalid",
          "unknown_calendar"
        )
      const request = resolveHomeRead(read, timezone, now)
      datasets.push(
        await requestHomeData({
          user: input.user,
          graphId,
          request,
          signal: input.signal,
          backendURL,
        })
      )
      checkCurrent()
    }
    if (dataIntent && !datasets.some((dataset) => dataset.status === "ready"))
      return {
        message: [
          ...new Set(
            datasets.flatMap((dataset) =>
              dataset.status === "unavailable" ? [dataset.message] : []
            )
          ),
        ].join(" "),
        filter: null,
        panels: [],
        datasets,
        requests: datasets.map((dataset) => dataset.request),
      }
  }
  // Fresh data has new IDs. Old presentation references must not be rebound by the model.
  const previousPlan =
    dataIntent ||
    memorySearch ||
    (input.previousPlan && "memorySearch" in input.previousPlan)
      ? null
      : input.previousPlan
  const prompt = buildHomePanelsPrompt({
    ...input,
    previousPlan,
    sources: dataIntent ? [] : sources,
    ...(dataIntent ? { datasets, dataOnly: true } : {}),
  })
  const text = await infer(HOME_PANELS_SYSTEM_PROMPT, prompt)
  try {
    const parse = (output: string) =>
      parseHomePlan(output, dataIntent ? [] : sources, {
        datasets,
        dataOnly: dataIntent,
      })
    let plan: ReturnType<typeof parseHomePlan>
    try {
      plan = parse(text)
    } catch (error) {
      if (!dataIntent || !(error instanceof HomePanelsValidationError))
        throw error
      plan = parse(
        await infer(
          `${HOME_PANELS_SYSTEM_PROMPT}\nYour previous presentation failed validation. Return only the specified JSON fields. Each panel id must match [a-zA-Z0-9][a-zA-Z0-9_-]{0,79}, for example memory-forecast. Copy sourceIds exactly from the supplied snapshot. Data panels have only id, title, layout, sourceIds; never output body, points, datasets or other values.`,
          prompt
        )
      )
    }
    if (dataIntent) {
      // The model chooses a supported presentation only. Factual prose is app-authored.
      plan.message = datasets
        .map((dataset) =>
          dataset.status === "unavailable"
            ? dataset.message
            : dataset.kind === "calendar"
              ? dataset.truncated
                ? "This is a partial read of the selected calendar for the requested window. More matching events may exist."
                : dataset.events.length
                  ? "Here are the matching events from the selected calendar for the requested window."
                  : "No matching events were found in the selected calendar for the requested window."
              : (dataset.projectionUnavailable ??
                (dataset.projection
                  ? "Recorded-memory activity includes a simple trailing-mean projection. Actual counts may differ."
                  : "Here is recorded-memory activity for the requested window."))
        )
        .join(" ")
      for (const [index, dataset] of datasets.entries()) {
        if (
          dataset.status !== "ready" ||
          plan.panels.some((panel) => panel.sourceIds.includes(dataset.id))
        )
          continue
        if (plan.panels.length >= 6) plan.panels.pop()
        plan.panels.push({
          id: `data-${index}`,
          title: "Data",
          layout: dataset.kind === "calendar" ? "calendar" : "line",
          sourceIds: [dataset.id],
        })
      }
      plan.panels = plan.panels.map((panel) => ({
        ...panel,
        title:
          datasets.find((dataset) => dataset.id === panel.sourceIds[0])
            ?.kind === "calendar"
            ? "Calendar"
            : panel.layout === "stats"
              ? "Memory in numbers"
              : "Recorded-memory activity",
      }))
    }
    if (memorySearch) {
      // A corpus search must not hide Home's unrelated sections or overstate absence.
      plan.filter = null
      if (
        !plan.panels.some((panel) =>
          panel.sourceIds.some((id) => id.startsWith("memory:"))
        )
      ) {
        if (plan.panels.length >= 6) plan.panels.pop()
        plan.panels.push({
          id: "memory-evidence",
          title: "Related memories",
          layout: "list",
          sourceIds: memorySearch.sources
            .slice(0, 6)
            .map((source) => source.id),
        })
        plan.message =
          "The search returned these memories, but I couldn’t confirm an exact answer. Open them to check the details."
      }
    }
    return {
      ...plan,
      ...(memorySearch ? { memorySearch } : {}),
      datasets,
      requests: datasets.map((dataset) => dataset.request),
    }
  } catch (error) {
    if (error instanceof HomePanelsValidationError) {
      console.warn("[Home panels] Invalid response:", error.diagnostic)
    }
    throw error
  }
}
