import ConsentGate from "@/components/onboarding/ConsentGate"
import Todos from "@/screens/Todos"

/**
 * To-dos inside the shell (`/todos`). The shell's onboarding gate decides once
 * per visit and can leave re-accepting the Terms to the chat, so this page
 * still asks for them itself before anything can be added (DITTO-2776).
 */
export default function TodosSurface() {
  return (
    <section class="h-full overflow-y-auto" data-main-surface="todos">
      <ConsentGate>
        <Todos />
      </ConsentGate>
    </section>
  )
}
