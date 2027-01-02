import { useWaiting } from "@/components/pixel3d/waiting"
import {
  ArrowRight,
  Check,
  Clock,
  Info,
  Loader2,
} from "@/components/shell/AppIcons"
import {
  type Component,
  createMemo,
  createSignal,
  Errored,
  flush,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { msg, T, useT } from "@/i18n"
import { Dynamic } from "@solidjs/web"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { GmailRecall, recallSource } from "./GmailRecall"
import { track } from "@/lib/analytics"
import { type ClickMark, isSecondClick, markClick } from "@/lib/doubleClick"
import { isFocusDropped } from "@/lib/restoreFocusIfDropped"
import { requestGenUIResponse } from "@/lib/genUIEvents"
import {
  GEN_UI_FREE_TEXT_ACTION_ID,
  GEN_UI_SKIP_ACTION_ID,
  genUIAnswerFor,
  isGenUISkip,
} from "@/lib/genUIAnswers"
import {
  clearGenUIDraft,
  genUIDraftAccount,
  genUIDraftFor,
  saveGenUIDraft,
} from "@/lib/genUIDrafts"
import { findAction, runAction } from "@/a2ui/actions/registry"
import { useActionHost } from "./useActionHost"
import { focusGenUIField } from "./genUIFieldFocus"
import {
  buildA2UIClientAction,
  GEN_UI_OTHER_VALUE,
  type GenUICardValue,
  type GenUIInput,
  type GenUIItem,
  type GenUISection,
  isGenUIOptionControl,
  resolveGenUIControl,
} from "./genUIProtocol"
import { GenUIField, genUIOptionLabel } from "./GenUIFields"
import {
  actionText,
  formatPicks,
  isChoiceSection,
  labelledAnswer,
  picksInAnswer,
} from "./genUIPicks"
import { GenUISettingControl } from "./GenUISettingControl"

// DITTO-2802: the billing cards (plans, top-ups, store purchases) load only
// when a card actually carries a billing control.
const GenUIBillingControl = lazy(() =>
  import("./GenUIBillingControl").then((module) => ({
    default: module.GenUIBillingControl,
  }))
)

/**
 * On a choice the round shows the pick and nothing else: a check, or empty.
 * The status the model sent only says what started picked.
 */
const ItemMark: Component<{
  item: GenUIItem
  picked?: boolean
  choice?: boolean
}> = (props) => (
  <span
    class="gen-ui-item-mark"
    data-status={
      props.choice
        ? props.picked
          ? "selected"
          : "unselected"
        : props.item.status
    }
    aria-hidden="true"
  >
    <Switch fallback={<Info />}>
      {/* A picked choice reads as a check regardless of the status glyph the
          model happened to send. Leaving the row on its calendar/info icon
          made a selected option look identical to an unselected one. */}
      <Match when={props.picked}>
        <Check />
      </Match>
      <Match when={props.choice}>{null}</Match>
      <Match when={props.item.status === "complete"}>
        <Check />
      </Match>
      <Match when={props.item.status === "working"}>
        <Loader2 />
      </Match>
      <Match when={props.item.status === "pending"}>
        <Clock />
      </Match>
    </Switch>
  </span>
)

const GenUISectionView: Component<{
  section: GenUISection
  onItemActivate?: (itemId: string) => void
  selectable?: boolean
  /** The items are choices, also once the card is sent and locked. */
  choice?: boolean
  isSelected?: (itemId: string) => boolean
  onToggle?: (itemId: string) => void
}> = (props) => (
  <section class="gen-ui-section" data-gen-ui-section={props.section.type}>
    <Show when={props.section.title}>
      <h4>{props.section.title}</h4>
    </Show>
    <Show when={props.section.body}>
      <p class="gen-ui-section-body">{props.section.body}</p>
    </Show>
    <Show when={props.section.items.length > 0}>
      <div class="gen-ui-items">
        <For each={props.section.items}>
          {(item) => {
            // A real <button> rather than a div with a handler, so the row
            // keeps keyboard activation and its accessible role.
            const picked = () => props.isSelected?.(item.id) ?? false
            // In a choice section `value` is what gets SUBMITTED, not something
            // to read: it renders as the machine token beside the label
            // ("World news ... world news") or as a sentence guillotined to
            // 14ch ("A quick overview..."). Either way it is noise next to the
            // label and description that already say the same thing. Keep it
            // for the other section types, where the right-hand column is the
            // fact being reported.
            const showValue = () =>
              !props.selectable &&
              !!item.value &&
              item.value.trim().toLowerCase() !==
                item.label.trim().toLowerCase()
            // A row whose value is a web address gets a real link. Search
            // results ("here are five places") arrived with the URL rendered
            // as dead truncated text, so a list of options was a list of
            // nothing to do. http(s) only — the value is model-authored, and
            // javascript:/data: must stay inert text.
            const valueHref = () => {
              if (!showValue()) return null
              const raw = item.value.trim()
              if (!/^https?:\/\//i.test(raw)) return null
              try {
                return new URL(raw).href
              } catch {
                return null
              }
            }
            const body = () => (
              <>
                <ItemMark item={item} picked={picked()} choice={props.choice} />
                <span class="gen-ui-item-copy">
                  <strong>{item.label}</strong>
                  <Show when={item.description}>
                    <small>{item.description}</small>
                  </Show>
                </span>
                <Show when={showValue()}>
                  <Show
                    when={valueHref()}
                    fallback={
                      <span class="gen-ui-item-value">{item.value}</span>
                    }
                  >
                    {(href) => (
                      <a
                        class="gen-ui-item-value is-link"
                        href={href()}
                        target="_blank"
                        rel="noopener noreferrer"
                        // The row itself may be a button (activatable rows);
                        // a link inside it must not also fire the row.
                        onClick={(event) => event.stopPropagation()}
                      >
                        Open
                      </a>
                    )}
                  </Show>
                </Show>
              </>
            )
            // Show, not a plain `if`: selectability changes when the card is
            // submitted, and an `if` here would be read once and never again,
            // leaving a sent card's rows clickable.
            return (
              <Show
                when={props.selectable}
                fallback={
                  <Show
                    when={props.onItemActivate}
                    fallback={
                      <div class="gen-ui-item" data-status={item.status}>
                        {body()}
                      </div>
                    }
                  >
                    {(activate) => (
                      <button
                        type="button"
                        class="gen-ui-item is-activatable"
                        data-status={item.status}
                        onClick={() => activate()(item.id)}
                      >
                        {body()}
                      </button>
                    )}
                  </Show>
                }
              >
                <button
                  type="button"
                  class={[
                    "gen-ui-item is-selectable",
                    { "is-picked": picked() },
                  ]}
                  data-status={item.status}
                  aria-pressed={picked() ? "true" : "false"}
                  onClick={() => props.onToggle?.(item.id)}
                >
                  {body()}
                </button>
              </Show>
            )
          }}
        </For>
      </div>
    </Show>
  </section>
)

/**
 * The card's own seed value for a field, in the one list shape every control
 * speaks. A multi-select seed arrives comma-separated because the wire field
 * is a plain string for every kind.
 */
const seedValuesFor = (input: GenUIInput): string[] => {
  if (!input.value.trim()) return []
  if (resolveGenUIControl(input) !== "multiselect") return [input.value]
  return input.value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export const GenUICard: Component<{
  value: GenUICardValue
  pageQuestions?: boolean
  conversationThreadID?: string
  onItemActivate?: (itemId: string) => void
  onSubmitted?: (result: {
    receipt: ComposeSubmitReceipt
    actionId: string
    label: string
  }) => void
}> = (props) => {
  // Everything the user has entered lives in the DRAFT STORE, not in a signal
  // owned by this component: the modal host mounts the card inside a <Show>,
  // so closing the modal destroys the component — and with it, when this
  // state was local, every answer the user had typed. Keying by uiId also
  // means the inline copy in the transcript and the modal copy are two views
  // of one form rather than two forms. See lib/genUIDrafts.
  const draft = () => genUIDraftFor(props.value.uiId)
  const t = useT()

  /**
   * What the card itself shipped, before any edit.
   *
   * A draft entry always wins, including an EMPTY one: "I cleared this field"
   * is an edit, and re-seeding it from `input.value` on the next open would
   * undo it in front of the user.
   */
  const seededFields = createMemo<Record<string, string[]>>(() =>
    Object.fromEntries(
      props.value.inputs.map((input) => [input.id, seedValuesFor(input)])
    )
  )
  const fieldValues = createMemo<Record<string, string[]>>(() => ({
    ...seededFields(),
    ...(draft()?.fields ?? {}),
  }))
  const valuesFor = (id: string): string[] => fieldValues()[id] ?? []
  const otherTextFor = (id: string): string => draft()?.other?.[id] ?? ""

  const [fieldErrors, setFieldErrors] = createSignal<Record<string, string>>({})
  const clearFieldError = (id: string): void => {
    // Clear the error as soon as the user acts on it; re-validated on submit.
    setFieldErrors((current) => {
      if (!current[id]) return current
      const { [id]: _cleared, ...rest } = current
      return rest
    })
  }
  const setField = (id: string, next: string[]): void => {
    saveGenUIDraft(props.value.uiId, {
      fields: { ...(draft()?.fields ?? {}), [id]: next },
    })
    clearFieldError(id)
  }
  const setOtherText = (id: string, next: string): void => {
    saveGenUIDraft(props.value.uiId, {
      other: { ...(draft()?.other ?? {}), [id]: next },
    })
    clearFieldError(id)
  }

  /**
   * Returns the first problem per field, or an empty object when the form is
   * good. Validation is deliberately shallow — required, "Other" with nothing
   * in it, and numeric bounds — because anything stricter would be the model
   * guessing at rules it cannot enforce on its own side anyway.
   *
   * No message repeats the field's label: it sits right above, and labels are
   * often whole questions ("What should it do first? is required.").
   */
  const validateFields = (): Record<string, string> => {
    const errors: Record<string, string> = {}
    for (const input of props.value.inputs) {
      const values = valuesFor(input.id).filter((value) => value.trim())
      if (input.required && values.length === 0) {
        errors[input.id] = t(msg("This field is required."))
        continue
      }
      if (
        values.includes(GEN_UI_OTHER_VALUE) &&
        !otherTextFor(input.id).trim()
      ) {
        errors[input.id] = t(msg("Type your other answer."))
        continue
      }
      if (resolveGenUIControl(input) !== "number") continue
      const raw = values[0] ?? ""
      if (!raw) continue
      const numeric = Number(raw)
      if (Number.isNaN(numeric)) {
        errors[input.id] = t(msg("Enter a number."))
      } else if (input.min !== undefined && numeric < input.min) {
        errors[input.id] = t(msg("Enter {{min}} or more."), { min: input.min })
      } else if (input.max !== undefined && numeric > input.max) {
        errors[input.id] = t(msg("Enter {{max}} or less."), { max: input.max })
      }
    }
    return errors
  }

  /**
   * One field's answer as the user would say it.
   *
   * Option values are model tokens ("mid_century", "3plus"); sending those
   * back would make Ditto read its own machine ids as the user's words. The
   * label is what was on screen, so the label is what gets sent.
   */
  const formatFieldAnswer = (input: GenUIInput): string => {
    const values = valuesFor(input.id).filter((value) => value.trim())
    if (values.length === 0) return ""
    const control = resolveGenUIControl(input)
    if (control === "boolean") return values[0] === "yes" ? "Yes" : "No"
    if (!isGenUIOptionControl(control)) return values[0].trim()
    return values
      .map((value) =>
        value === GEN_UI_OTHER_VALUE
          ? otherTextFor(input.id).trim()
          : genUIOptionLabel(input, value)
      )
      .filter(Boolean)
      .join(", ")
  }

  /** Field answers appended to the response so Ditto receives them as text. */
  const formatFieldAnswers = (): string =>
    props.value.inputs
      .map((input) => [input, formatFieldAnswer(input)] as const)
      .filter(([, answer]) => answer)
      .map(([input, answer]) => labelledAnswer(input.label, answer))
      .join("\n")

  const [sent, setSent] = createSignal(false)
  const [cursor, setCursor] = createSignal<{ uiId: string; fieldId: string }>()
  const setPage = (position: number) => {
    const field = props.value.inputs[position]
    if (field) setCursor({ uiId: props.value.uiId, fieldId: field.id })
  }
  const paged = () =>
    props.pageQuestions &&
    !sent() &&
    !props.value.settingControl &&
    !props.value.billingControl &&
    props.value.inputs.length > 1
  const index = () =>
    paged() && cursor()?.uiId === props.value.uiId
      ? Math.max(
          0,
          props.value.inputs.findIndex(
            (input) => input.id === cursor()?.fieldId
          )
        )
      : 0
  const [expandedDetails, setExpandedDetails] = createSignal(false)
  const foldDetails = () =>
    paged() &&
    index() > 0 &&
    !isResolved() &&
    props.value.sections.length > 0 &&
    props.value.sections.every(
      (section) => section.type === "checklist" || section.type === "facts"
    )
  const last = () => !paged() || index() === props.value.inputs.length - 1
  let cardRef: HTMLElement | undefined
  /**
   * Puts focus on a question once the state that shows it has rendered. A
   * swipe has no event, and must not pull focus out of the composer.
   */
  const focusField = (id: string, event?: MouseEvent) => {
    flush()
    if (cardRef && (event || isFocusDropped()))
      focusGenUIField(cardRef, id, event)
  }
  const move = (delta: number, event?: MouseEvent) => {
    if (!paged() || sending() || sent() || activeAction()) return
    const next = index() + delta
    if (next < 0 || next >= props.value.inputs.length) return
    if (delta > 0) {
      const id = props.value.inputs[index()].id
      const problem = validateFields()[id]
      if (problem) {
        setFieldErrors({ [id]: problem })
        focusField(id, event)
        return
      }
    }
    setError("")
    setMissing(undefined)
    setConfirmationAction(undefined)
    // Next, Back and Start replace or disable each other between steps, so the
    // pressed button can't keep focus.
    setPage(next)
    focusField(props.value.inputs[next].id, event)
  }
  const [start, setStart] = createSignal<Touch>()
  const endSwipe = (event: TouchEvent) => {
    const from = start()
    setStart(undefined)
    const to = event.changedTouches[0]
    if (!from || !to || from.identifier !== to.identifier) return
    const dx = from.clientX - to.clientX
    if (Math.abs(dx) > Math.max(48, Math.abs(from.clientY - to.clientY) * 2))
      move(dx > 0 ? 1 : -1)
  }

  /**
   * Fields rendered as groups: consecutive inputs sharing a `group` label sit
   * in one fieldset. This is what keeps a long form from reading as a stack
   * of unrelated boxes — "Budget", "Home", "Timing" instead of six questions
   * in a column — while leaving ungrouped cards exactly as they were.
   */
  const fieldGroups = createMemo<
    Array<{ key: string; label: string; inputs: GenUIInput[] }>
  >(() => {
    const groups: Array<{ key: string; label: string; inputs: GenUIInput[] }> =
      []
    const visible = paged() ? [props.value.inputs[index()]] : props.value.inputs
    for (const input of visible) {
      const label = input.group.trim()
      const last = groups.at(-1)
      if (last && last.label === label) last.inputs.push(input)
      else groups.push({ key: `${label}::${input.id}`, label, inputs: [input] })
    }
    return groups
  })

  const priorAnswer = () => genUIAnswerFor(props.value.uiId)
  const isResolved = createMemo(
    () =>
      (["complete", "failed"].includes(props.value.state) ||
        Boolean(priorAnswer())) &&
      !props.value.actions.some((action) => action.kind === "invoke")
  )

  // Choices picked from `options` sections, by item id. Multi-select: the
  // model uses this section for "pick what applies" as readily as "pick one",
  // and picking a single item covers the exclusive case anyway.
  const seededPicks = createMemo<string[]>(() =>
    props.value.sections
      .filter(isChoiceSection)
      .flatMap((section) =>
        section.items.filter((i) => i.status === "selected").map((i) => i.id)
      )
  )
  // A sent card shows what was sent. Its draft is gone by then, and the picks
  // it started with may not be the ones that went.
  const sentPicks = createMemo<string[] | undefined>(() => {
    const answer = priorAnswer()
    if (!answer || !isResolved()) return undefined
    // Typed words can read like a pick, but nothing was picked.
    return isGenUISkip(answer) || answer.actionId === GEN_UI_FREE_TEXT_ACTION_ID
      ? []
      : picksInAnswer(props.value.sections, answer.response)
  })
  const pickedItems = (): string[] =>
    sentPicks() ?? draft()?.picked ?? seededPicks()
  const togglePicked = (itemId: string): void => {
    setError("")
    const current = pickedItems()
    saveGenUIDraft(props.value.uiId, {
      picked: current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
    })
  }
  // A card that arrives finished reports statuses, unless picks were made here.
  const showsPicks = (): boolean =>
    !["complete", "failed"].includes(props.value.state) ||
    draft()?.picked !== undefined ||
    sentPicks() !== undefined
  const hasChoiceSection = createMemo(() =>
    props.value.sections.some(isChoiceSection)
  )
  const formatPickedAnswers = (): string =>
    formatPicks(props.value.sections, pickedItems())

  const reply = (): string => draft()?.reply ?? ""
  const setReply = (next: string): void =>
    saveGenUIDraft(props.value.uiId, { reply: next })
  const [sendingReply, setSendingReply] = createSignal(false)
  const [error, setError] = createSignal("")
  /**
   * What the last submit found missing. The line it shows is worked out from
   * the form as it is now, so it goes as soon as the form is fixed.
   */
  const [missing, setMissing] = createSignal<"fields" | "answer">()
  const missingText = (): string => {
    if (missing() === "fields") {
      const onScreen = paged()
        ? [props.value.inputs[index()]]
        : props.value.inputs
      return onScreen.some((input) => fieldErrors()[input.id])
        ? t(msg("Fill in the highlighted fields first."))
        : ""
    }
    if (
      missing() === "answer" &&
      !formatFieldAnswers() &&
      !formatPickedAnswers()
    )
      return t(msg("Fill in the form first."))
    return ""
  }
  const isOpen = () =>
    !["complete", "failed"].includes(props.value.state) &&
    !priorAnswer() &&
    !sent() &&
    !props.value.settingControl &&
    !props.value.billingControl
  // "Respond" buttons ask something ("Shall I?"). A card with none of these is
  // only telling the person something.
  const asksSomething = () =>
    props.value.inputs.length > 0 ||
    hasChoiceSection() ||
    props.value.actions.some((action) => action.kind === "respond")
  useWaiting(() => isOpen() && asksSomething())
  // A question can be the wrong question, so every one can be skipped. Cards
  // that run something locally and ready-made reply suggestions are offers,
  // not questions: nothing waits on them.
  const canSkip = () =>
    isOpen() &&
    !recallSource(props.value) &&
    !props.value.actions.some((action) => action.kind === "invoke") &&
    (asksSomething() || ["attention", "approval"].includes(props.value.state))
  // `invoke` actions (a2ui/actions/registry) run client-side — approve/cancel
  // a task, open a file, connect GitHub — rather than sending a chat message.
  // A client-side card-generation layer (a2ui/providers/*) builds cards that
  // use this verb, so it must be handled here too, not only in the deck.
  const actionHost = useActionHost()

  const [activeAction, setActiveAction] = createSignal<string>()
  const [confirmationAction, setConfirmationAction] = createSignal<string>()
  // The click that brought up "Confirm …", on the same button.
  let askingClick: ClickMark | null = null
  // And who was asked: another account has to be asked for itself.
  let askedAs = ""
  const invoke = async (
    action: GenUICardValue["actions"][number],
    event?: MouseEvent
  ) => {
    if (action.kind !== "invoke" || activeAction()) return
    const draftAccount = genUIDraftAccount()
    const confirmed =
      confirmationAction() === action.id && askedAs === draftAccount
    if (confirmed && event && isSecondClick(askingClick, event)) return
    setActiveAction(action.id)
    setError("")
    try {
      const outcome = await runAction(actionHost, action.action, action.args, {
        confirmed,
      })
      if (outcome.status === "needs-confirmation") {
        askingClick = event ? markClick(event) : null
        askedAs = draftAccount
        setConfirmationAction(action.id)
        setError(
          `${findAction(action.action)?.label ?? "This action"} cannot be undone. Confirm below to continue.`
        )
      } else if (outcome.status === "ran") {
        setConfirmationAction()
        if (action.action === "cancelTask" || action.action === "approveTask") {
          answeredAs = draftAccount
          setSent(true)
        }
      } else {
        setError("Ditto could not do that from here.")
      }
    } catch {
      setError("Ditto could not do that. Please try again.")
    } finally {
      setActiveAction()
    }
  }

  // ONE way to submit. Actions used to send the moment they were clicked,
  // fields travelled with whichever action happened to be pressed, and the
  // reply box had its own send — three different affordances answering one
  // card, with no way to know which one "counted". Buttons are selections
  // now, fields are fields, and a single Submit passes the whole answer to
  // the agent at once.
  const selectedActionId = (): string => draft()?.actionId ?? ""
  const setSelectedActionId = (next: string): void =>
    saveGenUIDraft(props.value.uiId, { actionId: next })
  const selectedAction = createMemo(() => {
    const picked = props.value.actions.find(
      (action) => action.id === selectedActionId()
    )
    if (picked) return picked
    // A single action needs no choosing; the submit button carries its label.
    return props.value.actions.length === 1 ? props.value.actions[0] : undefined
  })
  const [sending, setSending] = createSignal(false)
  const [skipping, setSkipping] = createSignal(false)

  // A sent card keeps its answers ON SCREEN — blanking the form the instant
  // it sends reads as losing it — but must not reopen holding a form that has
  // already gone to the agent, next to the "You answered" receipt for it. So
  // the draft is dropped when this card goes away, not when it sends.
  let answeredAs = ""
  onCleanup(() => {
    if (sent()) clearGenUIDraft(props.value.uiId, answeredAs)
  })

  const submit = async (event?: MouseEvent) => {
    if (
      sending() ||
      sent() ||
      activeAction() ||
      (Boolean(priorAnswer()) &&
        !props.value.actions.some((action) => action.kind === "invoke"))
    )
      return
    const problems = validateFields()
    setFieldErrors(problems)
    setMissing(undefined)
    const invalid = props.value.inputs.findIndex((input) => problems[input.id])
    if (invalid >= 0) {
      if (paged()) setPage(invalid)
      setError("")
      setMissing("fields")
      focusField(props.value.inputs[invalid].id, event)
      return
    }
    const action = selectedAction()
    if (action?.kind === "invoke") return invoke(action, event)
    // Picked choices are an answer in their own right, so a card offering
    // both ("pick the split" + "Log pull day") is satisfied by either.
    const choices = formatPickedAnswers()
    const choseAction = !!selectedActionId()
    if (props.value.actions.length > 1 && !choseAction && !choices) {
      setError("Choose an option first.")
      return
    }
    // A card whose options ARE the question — one generic action like
    // "Share hobbies" — must not send that canned line naming nothing. An
    // explicitly chosen action already says what the user meant, so it
    // stands on its own.
    if (hasChoiceSection() && !choices && !choseAction) {
      setError("Pick at least one option first.")
      return
    }
    const answers = formatFieldAnswers()
    const said = actionText(
      action,
      props.value.sections,
      pickedItems(),
      choseAction
    )
    const response = [said, choices, answers].filter(Boolean).join("\n\n")
    if (!response) {
      setError("")
      setMissing("answer")
      return
    }
    // A pure form card has no authored action to ride on, so the submit is a
    // synthetic one — the backend sees the same envelope either way.
    const submittedAs = action ?? {
      id: "form_submit",
      label: "Submit",
      kind: "respond" as const,
      response,
      style: "primary" as const,
    }
    answeredAs = genUIDraftAccount()
    setSending(true)
    setError("")
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: submittedAs.id,
      response,
      cardTitle: props.value.title,
      actionLabel: submittedAs.label,
      a2uiAction: buildA2UIClientAction(props.value, {
        ...submittedAs,
        response,
      }),
      ...(props.conversationThreadID
        ? { sessionId: props.conversationThreadID }
        : {}),
    })
    setSending(false)
    if (
      receipt.status === "started" ||
      receipt.status === "queued" ||
      receipt.status === "completed"
    ) {
      setSent(true)
      const source = recallSource(props.value)
      if (source) track("Gmail Recall Follow Up", { source })
      props.onSubmitted?.({
        receipt,
        actionId: submittedAs.id,
        label: submittedAs.label,
      })
      return
    }
    setError(receipt.reason ?? "Ditto could not send that response.")
  }

  // Skipping sends no answers and checks no fields: a required field on the
  // wrong question must not hold the person there. It still tells Ditto, or
  // the conversation would sit waiting on a card nobody will fill in.
  const skip = async () => {
    if (!canSkip() || sending() || sendingReply()) return
    const action = {
      id: GEN_UI_SKIP_ACTION_ID,
      label: t(msg("Skip")),
      kind: "respond" as const,
      response: t(
        msg(
          "I'm skipping this question. Don't guess my answers or ask it again."
        )
      ),
      style: "secondary" as const,
    }
    answeredAs = genUIDraftAccount()
    setSending(true)
    setSkipping(true)
    setError("")
    setFieldErrors({})
    setMissing(undefined)
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: action.id,
      response: action.response,
      cardTitle: props.value.title,
      actionLabel: action.label,
      a2uiAction: buildA2UIClientAction(props.value, action),
      ...(props.conversationThreadID
        ? { sessionId: props.conversationThreadID }
        : {}),
    })
    setSending(false)
    setSkipping(false)
    if (
      receipt.status === "started" ||
      receipt.status === "queued" ||
      receipt.status === "completed"
    ) {
      setSent(true)
      props.onSubmitted?.({
        receipt,
        actionId: action.id,
        label: action.label,
      })
      return
    }
    setError(receipt.reason ?? t(msg("Ditto could not skip this question.")))
  }

  // Cards frequently ask an open question ("which of these?", "what should I
  // call it?") that no preset action answers. Without a way to type, the card
  // is a dead end: the user can read the question and do nothing about it.
  // The reply rides the same respond path as an action button, using a
  // synthetic action so the backend sees the familiar envelope.
  const sendReply = async () => {
    const text = reply().trim()
    if (!text || sendingReply() || sending()) return
    const repliedAs = genUIDraftAccount()
    setSendingReply(true)
    setError("")
    const syntheticAction = {
      id: GEN_UI_FREE_TEXT_ACTION_ID,
      label: "Reply",
      kind: "respond" as const,
      response: text,
      style: "primary" as const,
    }
    const receipt = await requestGenUIResponse({
      uiId: props.value.uiId,
      actionId: syntheticAction.id,
      response: text,
      cardTitle: props.value.title,
      actionLabel: syntheticAction.label,
      a2uiAction: buildA2UIClientAction(props.value, syntheticAction),
      ...(props.conversationThreadID
        ? { sessionId: props.conversationThreadID }
        : {}),
    })
    setSendingReply(false)
    if (
      receipt.status === "started" ||
      receipt.status === "queued" ||
      receipt.status === "completed"
    ) {
      clearGenUIDraft(props.value.uiId, repliedAs)
      props.onSubmitted?.({
        receipt,
        actionId: syntheticAction.id,
        label: syntheticAction.label,
      })
      return
    }
    setError(receipt.reason ?? "Ditto could not send that reply.")
  }

  return (
    <article
      ref={(element) => {
        cardRef = element
      }}
      class="gen-ui-card"
      data-paged={paged() && !isResolved() ? "true" : undefined}
      onTouchStart={(event) => {
        setStart(
          paged() &&
            event.touches.length === 1 &&
            !(event.target as Element).closest(
              "input, textarea, select, button, a, summary, [role=slider], [role=button], [contenteditable]"
            )
            ? event.touches[0]
            : undefined
        )
      }}
      onTouchEnd={endSwipe}
      onTouchCancel={() => {
        setStart(undefined)
      }}
      data-gen-ui-presentation={props.value.presentation}
      data-gen-ui-state={props.value.state}
      aria-label={props.value.title}
    >
      <header class="gen-ui-header">
        <div>
          <Show when={props.value.eyebrow}>
            <p class="gen-ui-eyebrow">{props.value.eyebrow}</p>
          </Show>
          <h3>{props.value.title}</h3>
        </div>
        <span class="gen-ui-state" data-state={props.value.state}>
          {props.value.state}
        </span>
      </header>

      <Show when={props.value.summary}>
        <p class="gen-ui-summary">{props.value.summary}</p>
      </Show>

      <Show when={props.value.billingControl}>
        {(control) => (
          <Errored
            fallback={
              <p role="alert" class="text-sm text-muted-foreground">
                <T>Couldn't load billing controls. Reload to try again.</T>
              </p>
            }
          >
            <Loading fallback={null}>
              <GenUIBillingControl control={control()} />
            </Loading>
          </Errored>
        )}
      </Show>
      <Show when={!props.value.billingControl && props.value.settingControl}>
        {(control) => <GenUISettingControl control={control()} />}
      </Show>
      <Show when={!props.value.settingControl || props.value.billingControl}>
        <Dynamic
          component={foldDetails() ? "details" : "div"}
          class="gen-ui-sections"
          open={foldDetails() ? expandedDetails() : undefined}
          onToggle={(event: Event) => {
            if (
              event.target instanceof HTMLDetailsElement &&
              event.target === event.currentTarget
            ) {
              setExpandedDetails(event.target.open)
            }
          }}
        >
          <Show when={foldDetails()}>
            <summary class="cursor-pointer text-sm">
              <T>Details</T>
            </summary>
          </Show>
          <Show
            keyed
            when={recallSource(props.value) && props.value.uiId}
            fallback={
              <For each={props.value.sections}>
                {(section) => (
                  <GenUISectionView
                    section={section}
                    onItemActivate={
                      props.value.billingControl
                        ? undefined
                        : props.onItemActivate
                    }
                    selectable={
                      !props.value.billingControl &&
                      isChoiceSection(section) &&
                      !isResolved() &&
                      !sent()
                    }
                    choice={
                      !props.value.billingControl &&
                      isChoiceSection(section) &&
                      showsPicks()
                    }
                    isSelected={(itemId) => pickedItems().includes(itemId)}
                    onToggle={togglePicked}
                  />
                )}
              </For>
            }
          >
            {(uiId) => <GmailRecall uiId={uiId} card={props.value} />}
          </Show>
        </Dynamic>
      </Show>

      <Show
        when={
          !props.value.billingControl &&
          !isResolved() &&
          props.value.inputs.length > 0
        }
      >
        <div class="gen-ui-fields">
          <For each={fieldGroups()}>
            {(group) => (
              // A labelled group is a real <fieldset>, so a screen reader
              // announces "Budget" before each question inside it. An
              // ungrouped card gets a plain wrapper instead: a fieldset per
              // single field would announce a group that is not one.
              <Dynamic
                component={group.label ? "fieldset" : "div"}
                class={group.label ? "gen-ui-fieldgroup" : "gen-ui-fieldset"}
              >
                <Show when={group.label}>
                  <legend>{group.label}</legend>
                </Show>
                <For each={group.inputs}>
                  {(input) => (
                    <GenUIField
                      input={input}
                      values={valuesFor(input.id)}
                      otherText={otherTextFor(input.id)}
                      error={fieldErrors()[input.id]}
                      disabled={sending() || sent() || !!activeAction()}
                      onChange={(next) => setField(input.id, next)}
                      onOtherChange={(next) => setOtherText(input.id, next)}
                    />
                  )}
                </For>
              </Dynamic>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={
          !props.value.billingControl &&
          !isResolved() &&
          last() &&
          props.value.actions.length > 1
        }
      >
        <div class="gen-ui-choices" role="group" aria-label="Choose an option">
          <For each={props.value.actions}>
            {(action) => (
              <button
                type="button"
                class={[
                  "gen-ui-choice",
                  { "is-selected": selectedActionId() === action.id },
                ]}
                data-style={action.style}
                aria-pressed={
                  selectedActionId() === action.id ? "true" : "false"
                }
                disabled={sending() || sent() || !!activeAction()}
                onClick={() => {
                  setSelectedActionId(action.id)
                  setError("")
                }}
              >
                {action.label}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={
          !isResolved() &&
          !props.value.billingControl &&
          (props.value.actions.length > 0 || props.value.inputs.length > 0)
        }
      >
        <footer class="gen-ui-actions">
          <Show when={paged()}>
            <button
              type="button"
              class="gen-ui-action"
              disabled={
                index() === 0 || sending() || sent() || !!activeAction()
              }
              onClick={(event) => move(-1, event)}
            >
              <T>Back</T>
            </button>
            <span role="status" class="gen-ui-progress">
              {t(msg("Step {{n}} of {{total}}"), {
                n: index() + 1,
                total: props.value.inputs.length,
              })}
            </span>
          </Show>
          <Show
            when={last()}
            fallback={
              <button
                type="button"
                class="gen-ui-action"
                data-style="primary"
                onClick={(event) => move(1, event)}
              >
                <T>Next</T>
                <ArrowRight aria-hidden="true" />
              </button>
            }
          >
            <button
              type="button"
              class="gen-ui-action"
              data-style={selectedAction()?.style ?? "primary"}
              disabled={sending() || sent() || !!activeAction()}
              onClick={(event) => void submit(event)}
            >
              <span>
                {sent()
                  ? recallSource(props.value)
                    ? t(msg("Asked"))
                    : "Sent"
                  : confirmationAction() === selectedAction()?.id &&
                      confirmationAction()
                    ? `Confirm ${selectedAction()?.label.toLowerCase()}`
                    : sending() && !skipping()
                      ? "Sending…"
                      : props.value.actions.length === 1
                        ? props.value.actions[0].label
                        : "Submit"}
              </span>
              <Show
                when={sending() && !skipping()}
                fallback={<ArrowRight aria-hidden="true" />}
              >
                <Loader2 aria-hidden="true" />
              </Show>
            </button>
          </Show>
        </footer>
      </Show>
      {/* Free text exists only for cards that offer nothing else — a card
          asking in prose. Anywhere the card provides selections or fields,
          those plus the single Submit above are the one way to answer. */}
      <Show
        when={
          !props.value.billingControl &&
          !isResolved() &&
          props.value.inputs.length === 0 &&
          props.value.actions.length === 0
        }
      >
        <form
          class="gen-ui-reply"
          onSubmit={(event) => {
            event.preventDefault()
            void sendReply()
          }}
        >
          <label class="sr-only" for={`gen-ui-reply-${props.value.uiId}`}>
            Reply to {props.value.title}
          </label>
          <textarea
            id={`gen-ui-reply-${props.value.uiId}`}
            class="gen-ui-reply-input"
            rows="1"
            value={reply()}
            placeholder="Type your answer…"
            disabled={sendingReply() || sending()}
            onInput={(event) => setReply(event.currentTarget.value)}
            onKeyDown={(event) => {
              // Enter sends, Shift+Enter breaks the line — same contract as
              // the main composer, so the muscle memory carries over.
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.isComposing
              ) {
                return
              }
              event.preventDefault()
              void sendReply()
            }}
          />
          <button
            type="submit"
            class="gen-ui-reply-send"
            disabled={!reply().trim() || sendingReply() || sending()}
            aria-label="Send reply"
          >
            <Show when={sendingReply()} fallback={<ArrowRight />}>
              <Loader2 />
            </Show>
          </button>
        </form>
      </Show>

      <Show when={error() || missingText()}>
        <p class="gen-ui-error" role="alert">
          {error() || missingText()}
        </p>
      </Show>

      <Show when={canSkip()}>
        <button
          type="button"
          class="gen-ui-skip"
          disabled={sending() || sendingReply()}
          onClick={() => void skip()}
        >
          {/* One page of several: "Skip" alone would read as this page only. */}
          {skipping()
            ? t(msg("Skipping…"))
            : paged()
              ? t(msg("Skip all questions"))
              : t(msg("Skip"))}
        </button>
      </Show>

      {/* The card remembers what the user said — live submits and (via the
          pair's a2ui echo) answers from before this page load. */}
      <Show when={priorAnswer()}>
        {(prior) => (
          <p class="gen-ui-prior-answer">
            <Show
              when={isGenUISkip(prior())}
              fallback={
                <>
                  <strong>
                    You answered{prior().label ? ` · ${prior().label}` : ""}
                  </strong>
                  <span>{prior().response}</span>
                </>
              }
            >
              <strong>
                <T>You skipped this</T>
              </strong>
            </Show>
          </p>
        )}
      </Show>
    </article>
  )
}

export { GenUICardSchema, GenUICardTransportSchema } from "./genUIProtocol"
export type { GenUICardValue } from "./genUIProtocol"
