import type { JSX } from "@solidjs/web"
import { createMemo, For, Show } from "solid-js"
import { z } from "zod"

const style = z.object({ name: z.string() })
const profile = z.object({
  "big-five": z
    .union([
      z.string(),
      z.object({
        dimensionScores: z.record(
          z.string(),
          z.object({
            name: z.string(),
            level: z.string(),
            score: z.number(),
          })
        ),
      }),
    ])
    .optional(),
  disc: z
    .union([
      z.string(),
      z.object({
        primaryStyle: style,
        secondaryStyle: style.optional(),
      }),
    ])
    .optional(),
  mbti: z
    .union([z.string(), z.object({ personalityType: z.string() })])
    .optional(),
})

// The adapter can return compact results or plain summaries for larger profiles.
// Never serialize this projection back into the saved instruction.
function summary(text: string) {
  try {
    const data = profile.parse(JSON.parse(text))
    const big = data["big-five"]
    const traits =
      typeof big === "string"
        ? [
            {
              label: "Big Five",
              value:
                big.trim() === "Your Big Five personality profile:"
                  ? "Scores weren’t included in this instruction."
                  : big,
            },
          ]
        : Object.values(big?.dimensionScores ?? {}).map(
            ({ name, level, score }) => ({
              label: name,
              value:
                level.charAt(0).toUpperCase() + level.slice(1) + " · " + score,
            })
          )
    const { disc, mbti } = data
    const rows = []
    if (disc)
      rows.push({
        label: typeof disc === "string" ? "DISC" : "DISC primary",
        value: typeof disc === "string" ? disc : disc.primaryStyle.name,
      })
    if (typeof disc === "object" && disc.secondaryStyle)
      rows.push({ label: "DISC secondary", value: disc.secondaryStyle.name })
    if (mbti)
      rows.push({
        label: "MBTI",
        value: typeof mbti === "string" ? mbti : mbti.personalityType,
      })
    return {
      traits,
      rows,
      hasScores:
        typeof big === "object" && Object.keys(big.dimensionScores).length > 0,
    }
  } catch {
    return { traits: [], rows: [], hasScores: false }
  }
}

export default function PersonalityInstruction(props: {
  text: string
  children: JSX.Element
}) {
  const result = createMemo(() => summary(props.text))
  return (
    <div class="space-y-3 break-words text-sm">
      <p class="text-muted-foreground">
        When this profile and custom instructions are on, Ditto can use this
        instruction to adjust its tone and level of detail.
      </p>
      <Show
        when={result().traits.length || result().rows.length}
        fallback={
          <p>
            {props.text.trim().startsWith("{")
              ? "Open the instruction to review this profile."
              : props.text}
          </p>
        }
      >
        <Show when={result().hasScores}>
          <h4 class="font-medium">Big Five · 1–5</h4>
        </Show>
        <Results rows={result().traits} />
        <Show when={result().traits.length && result().rows.length}>
          <hr />
        </Show>
        <Results rows={result().rows} />
      </Show>
      <details>
        <summary class="min-h-11 cursor-pointer py-3 font-medium">
          Edit profile instruction
        </summary>
        <p class="mb-3 text-muted-foreground">
          You can replace the assessment data with your own instructions. Saving
          edits overrides this profile in your instructions and leaves your
          assessment history unchanged.
        </p>
        <div class="space-y-2">{props.children}</div>
      </details>
    </div>
  )
}

function Results(props: { rows: { label: string; value: string }[] }) {
  return (
    <Show when={props.rows.length}>
      {" "}
      <dl class="space-y-1.5">
        <For each={props.rows}>
          {(row) => (
            <div class="flex flex-wrap justify-between gap-x-3">
              <dt class="min-w-0 text-muted-foreground">{row.label}</dt>
              <dd class="min-w-0 font-medium tabular-nums">{row.value}</dd>
            </div>
          )}
        </For>
      </dl>
    </Show>
  )
}
