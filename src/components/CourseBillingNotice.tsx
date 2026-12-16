import { type Component, createMemo, Match, Show, Switch } from "solid-js"
import {
  appIdFromSpaceKgID,
  SpaceStudentChatBillingSchema,
  spaceStudentChatBillingURL,
} from "@/api/studentChatBilling"
import { T } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Tells a student in a company course Space who pays for the coach before
 * they send (DITTO-4055): their instructor, their own Ditto credits, or the
 * instructor up to a monthly limit and then their credits. Renders nothing
 * outside a course Space or while the answer is unknown.
 */
export const CourseBillingNotice: Component<{ kgID: string | undefined }> = (
  props
) => {
  const appId = () => appIdFromSpaceKgID(props.kgID)
  const query = useDittoQuery({
    queryKey: () => ["spaceStudentChatBilling", appId()],
    url: () => spaceStudentChatBillingURL(appId()),
    schema: SpaceStudentChatBillingSchema,
    enabled: () => appId().length > 0,
    staleTime: 30 * 1000,
  })
  const view = createMemo(() => {
    const data = queryData(query)
    if (!data || data.role === "manager" || !("leg" in data) || !data.leg)
      return undefined
    return { mode: data.mode, leg: data.leg }
  })
  return (
    <Show when={view()}>
      {(v) => (
        <p
          class="px-3 pb-1 text-xs text-muted-foreground"
          role="note"
          data-testid="course-billing-notice"
        >
          <Switch>
            <Match when={v().leg === "blocked"}>
              <T>
                You've reached this course's monthly coach limit. Ask your
                instructor for more.
              </T>
            </Match>
            <Match when={v().leg === "student"}>
              <T>This course's coach uses your Ditto credits.</T>
            </Match>
            <Match when={v().mode === "org_then_student"}>
              <T>
                Coach usage is included by your instructor up to a monthly
                limit, then uses your Ditto credits.
              </T>
            </Match>
            <Match when={true}>
              <T>Coach usage is included by your instructor.</T>
            </Match>
          </Switch>
        </p>
      )}
    </Show>
  )
}

export default CourseBillingNotice
