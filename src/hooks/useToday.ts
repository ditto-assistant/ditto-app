import { type Accessor, createSignal, onCleanup } from "solid-js"
import { dueDay } from "@/lib/todoDueDate"

const currentDay = () => dueDay(new Date().toISOString())

/**
 * Today in the viewer's own zone, "2027-03-15". It changes while a page stays
 * open overnight, and right away when a sleeping tab is shown again.
 */
export function useToday(): Accessor<string> {
  const [today, setToday] = createSignal(currentDay())
  const check = () => setToday(currentDay())
  const timer = setInterval(check, 60_000)
  document.addEventListener("visibilitychange", check)
  onCleanup(() => {
    clearInterval(timer)
    document.removeEventListener("visibilitychange", check)
  })
  return today
}
