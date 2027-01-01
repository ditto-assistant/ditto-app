import { msg, type useT } from "@/i18n"

/** What goes away with a workflow that has this many schedules. */
export function deleteWorkflowText(
  t: ReturnType<typeof useT>,
  name: string,
  schedules: number,
  // Which workflows break without it (useWorkflowCallersWarning).
  callers = ""
): string {
  const question = deleteQuestion(t, name, schedules)
  return callers ? `${question} ${callers}` : question
}

function deleteQuestion(
  t: ReturnType<typeof useT>,
  name: string,
  schedules: number
): string {
  if (schedules === 0) return t(msg('Delete workflow "{{name}}"?'), { name })
  return schedules === 1
    ? t(
        msg(
          'Delete workflow "{{name}}"? Its schedule and past runs are deleted too. This can\'t be undone.'
        ),
        { name }
      )
    : t(
        msg(
          'Delete workflow "{{name}}"? Its schedules and past runs are deleted too. This can\'t be undone.'
        ),
        { name }
      )
}
