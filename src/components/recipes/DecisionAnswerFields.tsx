import { removesListItem } from "@/lib/doubleClick"
import { Plus, Trash2 } from "lucide-solid"
import { type Component, createStore, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DECISION_FIELD_TYPES,
  type DecisionField,
  decisionFieldsOf,
  decisionSchemaOf,
} from "./decisionSchema"

// DecisionAnswerFields edits the answer a decision step asks the model for:
// one row per field (its name, whether it is yes/no, text or a number, and
// for text the values it may take). Every change writes the step's
// outputSchema. Rows live here so a field whose name is being retyped does not
// drop out of the list while its name is empty; a nameless row is simply left
// out of the schema until it has one.

const TYPE_LABELS: Record<string, string> = {
  boolean: "Yes / no",
  string: "Text",
  number: "Number",
}

interface Row extends DecisionField {
  id: number
  // The allowed values as typed ("spam, abuse, "), so a trailing comma
  // survives until the next value is typed.
  enumText: string
  // The name branches read this field by. It follows `name`, except while the
  // name is empty or taken by another field. "" for a new field until its name
  // is first left, so a half-typed name never picks up another field's branch.
  readAs: string
}

/** A field that branches read as `from` is now called `to`. */
export interface FieldRename {
  from: string
  to: string
}

const withoutEnum = (extra: Record<string, unknown>) => {
  const { enum: _values, ...rest } = plain(extra) as Record<string, unknown>
  return rest
}

const valuesOf = (text: string): string[] =>
  text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)

const nameTaken = (list: Row[], row: Row) =>
  list.some(
    (r) => r.id !== row.id && (r.name === row.name || r.readAs === row.name)
  )

let rowCounter = 0

// A plain copy of a stored value: the form's store hands out proxies, and a
// schema written back into it must not carry them.
const plain = (v: unknown): unknown => {
  if (v == null) return v
  try {
    return JSON.parse(JSON.stringify(v)) as unknown
  } catch {
    return undefined
  }
}

export const DecisionAnswerFields: Component<{
  outputKey: string
  schema: unknown
  // `renames` are the fields whose branches have to follow a new name.
  onChange: (schema: Record<string, unknown>, renames: FieldRename[]) => void
  selectClass: string
  optionClass: string
}> = (props) => {
  // Read once: the inspector remounts for each step it shows.
  const base = plain(props.schema)
  const [rows, setRows] = createStore<{ list: Row[] }>({
    list: decisionFieldsOf(base).map((f) => ({
      ...f,
      id: rowCounter++,
      enumText: f.enum.join(", "),
      readAs: f.name,
    })),
  })
  // One change to the rows: the schema and the renames are read from the same
  // draft, before the store has settled.
  const change = (edit: (list: Row[]) => Row[]) => {
    let schema: Record<string, unknown> = {}
    const renames: FieldRename[] = []
    setRows((s) => {
      s.list = edit(s.list)
      for (const r of s.list) {
        if (!r.readAs || !r.name || r.name === r.readAs) continue
        if (nameTaken(s.list, r)) continue
        renames.push({ from: r.readAs, to: r.name })
        r.readAs = r.name
      }
      schema = decisionSchemaOf(
        s.list.map((r) => ({
          name: r.name,
          type: r.type,
          enum: r.type === "string" ? valuesOf(r.enumText) : [],
          description: r.description,
          required: r.required,
          extra: plain(r.extra) as Record<string, unknown>,
        })),
        base
      )
    })
    props.onChange(schema, renames)
  }
  // A new field has its first full name: from now on its branches follow it.
  const settleName = (id: number) =>
    setRows((s) => {
      const r = s.list.find((x) => x.id === id)
      if (r && !r.readAs && r.name && !nameTaken(s.list, r)) r.readAs = r.name
    })
  const update = (id: number, patch: Partial<Row>) =>
    change((list) => {
      const r = list.find((x) => x.id === id)
      if (r) Object.assign(r, patch)
      return list
    })
  const add = () =>
    change((list) => [
      ...list,
      {
        id: rowCounter++,
        name: "",
        type: "string",
        enum: [],
        enumText: "",
        readAs: "",
        description: "",
        required: true,
        extra: {},
      },
    ])
  const remove = (id: number) =>
    change((list) => list.filter((x) => x.id !== id))
  const key = () => props.outputKey.trim() || "decision"

  return (
    <div
      class="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2"
      data-testid="decision-answer-fields"
    >
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-sm font-medium">Answer fields</span>
        <span class="text-xs text-muted-foreground">
          What the model decides. Branches read them as {key()}.&lt;field&gt;.
        </span>
      </div>
      <Show
        when={rows.list.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            Add at least one field the decision answers.
          </p>
        }
      >
        <For each={rows.list} keyed={(r) => r.id}>
          {(row) => (
            <div class="flex flex-col gap-2 rounded-md border border-border/50 bg-card px-2.5 py-2">
              <div class="flex items-center gap-2">
                <Input
                  class="h-8 flex-1"
                  aria-label="Field name"
                  value={row().name}
                  placeholder="e.g. worth_acting"
                  onInput={(e) =>
                    update(row().id, {
                      // A branch reads "<outputKey>.<field>", so a dot
                      // would read as a nested field.
                      name: e.currentTarget.value.replace(/[\s.]+/g, "_"),
                    })
                  }
                  onBlur={() => settleName(row().id)}
                />
                <select
                  class={props.selectClass + " h-8"}
                  aria-label="Field type"
                  value={row().type}
                  onChange={(e) =>
                    // Values written for the old type would make every
                    // answer of the new one invalid, so they go with it.
                    update(row().id, {
                      type: e.currentTarget.value,
                      extra: withoutEnum(row().extra),
                    })
                  }
                >
                  <For each={[...DECISION_FIELD_TYPES]}>
                    {(t) => (
                      <option class={props.optionClass} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    )}
                  </For>
                  {/* A type set elsewhere (an array, say) stays as it was. */}
                  <Show
                    when={
                      !(DECISION_FIELD_TYPES as readonly string[]).includes(
                        row().type
                      )
                    }
                  >
                    <option class={props.optionClass} value={row().type}>
                      {row().type}
                    </option>
                  </Show>
                </select>
                <Button
                  ref={removesListItem}
                  type="button"
                  size="sm"
                  variant="ghost"
                  title="Remove field"
                  aria-label="Remove field"
                  onClick={() => remove(row().id)}
                >
                  <Trash2 size={13} class="text-destructive" />
                </Button>
              </div>
              <Show when={row().type === "string"}>
                <Input
                  class="h-8"
                  aria-label="Allowed values"
                  value={row().enumText}
                  placeholder="Allowed values, e.g. spam, abuse, actionable (empty: any text)"
                  onInput={(e) =>
                    update(row().id, { enumText: e.currentTarget.value })
                  }
                />
              </Show>
              <Input
                class="h-8"
                aria-label="What this field means"
                value={row().description}
                placeholder="What this field means (helps the model answer)"
                onInput={(e) =>
                  update(row().id, { description: e.currentTarget.value })
                }
              />
            </div>
          )}
        </For>
      </Show>
      <Button
        type="button"
        size="sm"
        variant="outline"
        class="w-fit"
        onClick={add}
      >
        <Plus size={14} /> Add field
      </Button>
    </div>
  )
}
