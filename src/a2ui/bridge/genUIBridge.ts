/**
 * Bridge: backend `gen_ui` card → the Ditto A2UI catalog.
 *
 * WHY THIS EXISTS
 *
 * backend#2125 deliberately keeps its A2UI envelope narrow. Its own comment
 * states the security boundary: "the nested LLM supplies data, while Ditto
 * supplies the catalog, component topology, bindings, and events." It emits
 * six fixed components (DittoCard/Header/Summary/Section/SettingControl/
 * Action) built deterministically from a validated semantic card.
 *
 * That boundary is worth keeping — an agent that can author arbitrary
 * component trees is a much larger attack surface. So instead of widening the
 * wire format, this module upgrades the RENDERING: it expands each validated
 * semantic section into the full Basecoat (luma) vocabulary.
 *
 *   section.type "text"      → Text
 *   section.type "facts"     → Table          (label/value pairs)
 *   section.type "checklist" → List + ListRow + StatusChip per item
 *   section.type "options"   → ChoicePanel    (≤4) or RadioGroup (>4)
 *   section.type "progress"  → Progress + per-item status rows
 *   settingControl           → RadioGroup (≤4) or Select (>4)
 *   actions                  → Button (primary/secondary/destructive)
 *
 * The agent still cannot choose any of this: the mapping is fixed here, on the
 * client, exactly as the topology is fixed on the server.
 */

import { msg, type TranslateFn } from "@/i18n"
import type { A2UIComponent } from "../runtime/types"

/* --- Card shape ---------------------------------------------------------
   `genUIProtocol.ts` is the single source of truth for the wire contract with
   backend#2125 (it also verifies the A2UI envelope). This module only decides
   how a validated card is rendered, so it imports those types rather than
   restating them. */

export type {
  GenUICardValue,
  GenUIItem,
  GenUISection,
  GenUISettingControl,
} from "@/components/chat-message/genUIProtocol"

import type {
  GenUICardValue,
  GenUISection,
} from "@/components/chat-message/genUIProtocol"

/** Backend card state → the catalog's StatusValue vocabulary. */
const STATE_TO_STATUS = {
  attention: "needs-approval",
  approval: "needs-approval",
  working: "working",
  complete: "done",
  failed: "failed",
} as const

/** Per-item status → StatusValue. */
const ITEM_TO_STATUS = {
  pending: "waiting",
  ready: "idle",
  working: "working",
  complete: "done",
  failed: "failed",
  selected: "done",
  error: "failed",
} as const

const ITEM_STATUS_LABELS = {
  pending: msg("Waiting"),
  ready: msg("Ready"),
  working: msg("Working"),
  complete: msg("Done"),
  failed: msg("Failed"),
  selected: msg("Selected"),
  error: msg("Error"),
} as const

export interface BridgeResult {
  components: A2UIComponent[]
  data: Record<string, unknown>
}

/**
 * Expand a validated backend card into catalog components plus the data model
 * they bind against. Pure and deterministic — same card in, same tree out.
 */
export function genUIToA2UI(
  card: GenUICardValue,
  t: TranslateFn = (key) => key
): BridgeResult {
  const components: A2UIComponent[] = []
  const rootChildren: string[] = []
  const data: Record<string, unknown> = { card, choice: {}, setting: {} }

  const push = (component: A2UIComponent) => {
    components.push(component)
    return component.id
  }

  /* --- Header ---------------------------------------------------------- */
  if (card.eyebrow) {
    rootChildren.push(
      push({
        id: "eyebrow",
        component: "Text",
        variant: "label",
        uppercase: true,
        tone: "muted",
        text: card.eyebrow,
      })
    )
  }

  rootChildren.push(
    push({
      id: "headerRow",
      component: "Row",
      gap: "sm",
      justify: "between",
      children: ["title", "state"],
    })
  )
  push({
    id: "title",
    component: "Text",
    variant: "headline",
    text: card.title,
  })
  push({
    id: "state",
    component: "StatusChip",
    // State is never colour alone: StatusChip pairs a glyph with this label.
    label: card.state,
    status: STATE_TO_STATUS[card.state],
  })

  if (card.summary) {
    rootChildren.push(
      push({
        id: "summary",
        component: "Text",
        variant: "body",
        text: card.summary,
      })
    )
  }

  /* --- Sections -------------------------------------------------------- */
  card.sections.forEach((section, i) => {
    rootChildren.push(`section-${i}`)
    // Billing uses the local control. The generic preview may show facts, but
    // options, files and links must not create model-bound interactions.
    const displaySection =
      card.billingControl && section.type !== "text"
        ? {
            ...section,
            type: "facts" as const,
            items: section.items.map((item) => ({
              ...item,
              value:
                [
                  item.value || item.description,
                  section.type === "checklist" || section.type === "progress"
                    ? t(ITEM_STATUS_LABELS[item.status])
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—",
            })),
          }
        : section
    components.push(...expandSection(displaySection, i, data))
  })

  /* --- Setting control -------------------------------------------------- */
  // The generic catalog preview is read-only for billing. Production renders
  // the trusted control with GenUIBillingControl, which fetches current state
  // and owns local consent; it never binds a payment to an A2UI/model event.
  if (card.billingControl) {
    data.billingControl = card.billingControl
    rootChildren.push(
      push({
        id: "billingControl",
        component: "Text",
        variant: "body",
        text: t(
          msg(
            "Billing controls refresh account prices and permissions. Payments require local confirmation."
          )
        ),
      })
    )
  }
  if (card.settingControl && !card.billingControl) {
    const control = card.settingControl
    data.setting = { [control.key]: control.current }
    const id = "settingControl"
    rootChildren.push(id)
    // ≤4 options stay visible; more collapse into a Select.
    if (control.options.length <= 4) {
      push({
        id,
        component: "RadioGroup",
        label: control.label,
        value: { path: `/setting/${control.key}` },
        options: control.options.map((o) => ({
          value: o.value,
          label: o.label,
          description: o.description,
        })),
        action: {
          event: {
            name: "settingChange",
            // The chosen value rides along as a binding, resolved at dispatch.
            // Without it the host knew WHICH setting changed but not to what.
            context: {
              key: control.key,
              value: { path: `/setting/${control.key}` },
            },
          },
        },
      })
    } else {
      push({
        id,
        component: "Select",
        label: control.label,
        value: { path: `/setting/${control.key}` },
        options: control.options.map((o) => ({
          value: o.value,
          label: o.label,
        })),
        action: {
          event: {
            name: "settingChange",
            context: {
              key: control.key,
              value: { path: `/setting/${control.key}` },
            },
          },
        },
      })
    }
  }

  /* --- Actions ---------------------------------------------------------- */
  if (card.actions.length > 0 && !card.billingControl) {
    const actionIds = card.actions.map((action, i) => {
      const id = `action-${i}`
      push({
        id,
        component: "Button",
        label: action.label,
        variant: action.style === "destructive" ? "secondary" : action.style,
        tone: action.style === "destructive" ? "destructive" : undefined,
        // `respond` mirrors the backend's own event (actionId + response), so
        // that contract is unchanged. `invoke` names a registry action and its
        // arguments; the host validates both before anything runs.
        action:
          action.kind === "invoke"
            ? {
                event: {
                  name: "invoke",
                  context: {
                    actionId: action.id,
                    invoke: action.action,
                    args: action.args,
                  },
                },
              }
            : {
                event: {
                  name: "respond",
                  context: { actionId: action.id, response: action.response },
                },
              },
      })
      return id
    })
    rootChildren.push(
      push({
        id: "actions",
        component: "Row",
        gap: "sm",
        justify: "end",
        children: actionIds,
      })
    )
  }

  components.unshift({
    id: "root",
    component: "Column",
    gap: "md",
    children: rootChildren,
  })

  return { components, data }
}

/** Expand one semantic section into the richest fitting luma component. */
function expandSection(
  section: GenUISection,
  index: number,
  data: Record<string, unknown>
): A2UIComponent[] {
  const id = `section-${index}`
  const out: A2UIComponent[] = []
  const bodyId = `${id}-body`
  const innerId = `${id}-inner`

  const wrap = (): A2UIComponent => ({
    id,
    component: "Section",
    title: section.title || undefined,
    child: innerId,
  })

  const body: A2UIComponent[] = []
  if (section.body) {
    body.push({
      id: bodyId,
      component: "Text",
      variant: "body",
      text: section.body,
    })
  }

  switch (section.type) {
    case "facts": {
      // Label/value pairs compare cleanly in a table.
      data[`facts${index}`] = section.items.map((item) => ({
        label: item.label,
        value: item.value,
      }))
      out.push({
        id: `${id}-table`,
        component: "Table",
        caption: section.title || "Details",
        columns: [
          { key: "label", label: "Field" },
          { key: "value", label: "Value" },
        ],
        rows: { path: `/facts${index}` },
        emptyState: `${id}-empty`,
      })
      out.push({
        id: `${id}-empty`,
        component: "EmptyState",
        title: "Nothing to show",
        body: "This section has no details yet.",
      })
      break
    }

    case "checklist":
    case "progress": {
      data[`items${index}`] = section.items.map((item) => ({
        label: item.label,
        value: item.value,
        description: item.description,
        status: ITEM_TO_STATUS[item.status],
        // Carried so a row that names a user-owned file can open it. Without
        // this, a checklist of produced files listed them and did nothing.
        fileId: item.fileId ?? "",
      }))
      if (section.type === "progress") {
        const done = section.items.filter((i) => i.status === "complete").length
        data[`progress${index}`] = section.items.length
          ? Math.round((done / section.items.length) * 100)
          : 0
        out.push({
          id: `${id}-progress`,
          component: "Progress",
          label: section.title || "Progress",
          value: { path: `/progress${index}` },
        })
      }
      out.push({
        id: `${id}-list`,
        component: "List",
        items: { path: `/items${index}` },
        template: `${id}-row`,
        emptyState: `${id}-empty`,
      })
      out.push({
        id: `${id}-row`,
        component: "ListRow",
        title: "${label}",
        subtitle: "${description}",
        trailing: `${id}-chip`,
        // Rows without a fileId resolve to an empty id, and `openFile`
        // refuses a missing argument — so a row for an unsaved file is inert
        // rather than opening something arbitrary.
        action: {
          event: {
            name: "invoke",
            context: {
              actionId: `${id}-open`,
              invoke: "openFile",
              args: { fileId: { path: "fileId" } },
            },
          },
        },
      })
      out.push({
        id: `${id}-chip`,
        component: "StatusChip",
        label: "${status}",
        // Bound, so each row's glyph matches its own state rather than
        // showing a constant icon next to a varying label.
        status: { path: "status" },
      })
      out.push({
        id: `${id}-empty`,
        component: "EmptyState",
        title: "Nothing here yet",
        body: "Items will appear as work progresses.",
      })
      break
    }

    case "options": {
      const options = section.items.slice(0, 4).map((item) => ({
        id: item.id,
        label: item.label,
        description: item.description,
      }))
      if (section.items.length <= 4) {
        out.push({
          id: `${id}-choice`,
          component: "ChoicePanel",
          headline: section.title || "Choose one",
          context: section.body || undefined,
          selectedId: { path: `/choice/${index}` },
          options,
          action: {
            event: { name: "respond", context: { sectionIndex: index } },
          },
        })
      } else {
        out.push({
          id: `${id}-radio`,
          component: "RadioGroup",
          label: section.title || "Choose one",
          value: { path: `/choice/${index}` },
          options: section.items.map((item) => ({
            value: item.id,
            label: item.label,
            description: item.description,
          })),
          action: {
            event: { name: "respond", context: { sectionIndex: index } },
          },
        })
      }
      break
    }

    case "media": {
      // One player per item that actually names a user-owned file. Items
      // without a fileId are dropped rather than rendered as broken players —
      // a model that forgets the id gets nothing, not a dead control.
      section.items
        .filter((item) => item.fileId)
        .forEach((item, i) => {
          out.push({
            id: `${id}-media-${i}`,
            component: "MediaPlayer",
            fileId: item.fileId as string,
            title: item.label,
            // The transcript rides on the section, so a single recording can
            // carry cues without inflating every item.
            ...(i === 0 && section.transcript?.length
              ? { transcript: section.transcript }
              : {}),
          })
        })
      break
    }

    case "links": {
      // Ditto files become file cards (openable in-product); external links
      // become inert citation chips that fetch nothing until clicked.
      section.items.forEach((item, i) => {
        if (item.fileId) {
          out.push({
            id: `${id}-file-${i}`,
            component: "FileRefCard",
            fileId: item.fileId,
            label: item.label,
            caption: item.description || undefined,
          })
        } else if (item.href) {
          out.push({
            id: `${id}-cite-${i}`,
            component: "CitationChip",
            href: item.href,
            label: item.label,
            index: i + 1,
          })
        }
      })
      break
    }

    default:
      break
  }

  // `options` renders its own headline, so it does not get a Section wrapper.
  const isSelfTitled = section.type === "options"
  const innerChildren = [
    ...body.map((b) => b.id),
    ...out
      .filter(
        (c) =>
          !c.id.endsWith("-empty") &&
          !c.id.endsWith("-row") &&
          !c.id.endsWith("-chip")
      )
      .map((c) => c.id),
  ]

  if (isSelfTitled) {
    // Collapse to the choice component directly under the given section id.
    const primary = out[0]
    primary.id = id
    return [...body, ...out]
  }

  return [
    wrap(),
    {
      id: innerId,
      component: "Column",
      gap: "sm",
      children: innerChildren,
    },
    ...body,
    ...out,
  ]
}
