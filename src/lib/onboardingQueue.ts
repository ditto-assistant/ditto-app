import type { OnboardingJourney } from "@/api/onboarding"
import { hasErrorStatus } from "@/types/errors"

export type OnboardingSelection = { slot: string; connectionId: string }
export type OnboardingCommand =
  | ({ kind: "select" } & OnboardingSelection)
  | { kind: "dismiss"; dismissed: boolean }
  | { kind: "activate" }
type Job = {
  command: OnboardingCommand
  resolve: (journey: OnboardingJourney) => void
  reject: (error: unknown) => void
}

/** Owns acknowledged revisions separately from optimistic presentation. */
export class OnboardingQueue {
  private acknowledged: OnboardingJourney
  private jobs: Job[] = []
  private failed: OnboardingSelection[] = []
  private running = false
  private disposed = false
  error: unknown = undefined

  constructor(
    initial: OnboardingJourney,
    private readonly options: {
      send: (
        command: OnboardingCommand,
        revision: number
      ) => Promise<OnboardingJourney>
      refresh: () => Promise<OnboardingJourney>
      changed: () => void
      saved: (journey: OnboardingJourney) => void
      persist: (selections: OnboardingSelection[]) => void
    }
  ) {
    this.acknowledged = initial
  }

  adopt(journey: OnboardingJourney) {
    if (
      journey.id === this.acknowledged.id &&
      journey.revision >= this.acknowledged.revision
    ) {
      this.acknowledged = journey
      this.options.changed()
    }
  }

  get selections(): OnboardingSelection[] {
    const latest = new Map<string, OnboardingSelection>()
    for (const selection of [
      ...this.failed,
      ...this.jobs.flatMap((job) =>
        job.command.kind === "select" ? [job.command] : []
      ),
    ]) {
      latest.set(selection.slot, {
        slot: selection.slot,
        connectionId: selection.connectionId,
      })
    }
    return [...latest.values()]
  }

  get view(): OnboardingJourney {
    const selections = this.selections
    return {
      ...this.acknowledged,
      requirements: this.acknowledged.requirements.map((requirement) => {
        const selection = selections.find(
          (item) => item.slot === requirement.id
        )
        return selection
          ? {
              ...requirement,
              connectionId: selection.connectionId,
              status: "connected" as const,
            }
          : requirement
      }),
    }
  }

  get terminal() {
    return this.jobs.find((job) => job.command.kind !== "select")?.command.kind
  }

  private changed() {
    this.options.persist(this.selections)
    this.options.changed()
  }

  enqueue(command: OnboardingCommand): Promise<OnboardingJourney> {
    if (this.disposed || this.terminal)
      return Promise.reject(new Error("Onboarding action already in progress"))
    if (command.kind === "select")
      this.failed = this.failed.filter((item) => item.slot !== command.slot)
    this.retry()
    const promise = new Promise<OnboardingJourney>((resolve, reject) =>
      this.jobs.push({ command, resolve, reject })
    )
    this.changed()
    void this.drain()
    return promise
  }

  restore(selections: OnboardingSelection[]) {
    // TLA+ counterexample (noSelectAfterTerminal):
    // State 1 (init: jobs=[]) -> State 2 (enqueueActivate: jobs=["activate"])
    // -> State 3 (restore: jobs=["activate", "select"]).
    // Guard restore and retry with the same disposed/terminal boundary as enqueue.
    if (this.disposed || this.terminal) return
    this.failed = selections
    this.retry()
  }

  retry() {
    if (this.disposed || this.terminal) return
    this.error = undefined
    const selections = this.failed
    this.failed = []
    for (const selection of selections) {
      this.jobs.push({
        command: { kind: "select", ...selection },
        resolve: () => {},
        reject: () => {},
      })
    }
    this.changed()
    void this.drain()
  }

  private async drain() {
    if (this.running || this.disposed) return
    this.running = true
    try {
      while (this.jobs.length && !this.disposed) {
        const job = this.jobs[0]
        let result: OnboardingJourney
        try {
          result = await this.options.send(
            job.command,
            this.acknowledged.revision
          )
        } catch (error) {
          if (!hasErrorStatus(error, 409) || this.disposed) throw error
          // A different tab/device may have advanced the journey. Rebase once
          // on server truth; never invent or increment a revision locally.
          this.adopt(await this.options.refresh())
          if (this.disposed) return
          result = await this.options.send(
            job.command,
            this.acknowledged.revision
          )
        }
        if (this.disposed) return
        this.adopt(result)
        this.jobs.shift()
        this.options.saved(this.acknowledged)
        this.changed()
        job.resolve(this.acknowledged)
      }
    } catch (error) {
      if (this.disposed) return
      this.failed = this.selections
      const jobs = this.jobs
      this.jobs = []
      this.error = error
      this.changed()
      for (const job of jobs) job.reject(error)
    } finally {
      this.running = false
    }
  }

  dispose() {
    this.disposed = true
    for (const job of this.jobs) job.reject(new Error("Onboarding view closed"))
    this.jobs = []
    // Keep the synchronous local copy for a reload. Terminal actions are never
    // replayed automatically; only the explicitly selected accounts are saved.
  }
}
