import { queryData } from "@/lib/queryData"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
} from "solid-js"
import type { MCPTool } from "@/api/mcpTools"
import { Button } from "@/components/ui/button"
import { useMCPTools, useUpdateGraphKeyTools } from "@/hooks/useAppStore"
import { T } from "@/i18n"
import ToolPicker from "./ToolPicker"

const GraphKeyToolEditor: Component<{
  keyId: number
  initialTools?: string[] | null
  onSaved?: (tools: string[]) => void
}> = (props) => {
  const mcpTools = useMCPTools()
  const updateTools = useUpdateGraphKeyTools()

  const allTools = createMemo<MCPTool[]>(() =>
    mcpTools.isPending ? [] : (queryData(mcpTools)?.tools ?? [])
  )
  const allNames = createMemo(() => allTools().map((t) => t.name))
  const [sel, setSel] = createSignal<string[]>(
    props.initialTools && props.initialTools.length
      ? [...props.initialTools]
      : []
  )
  const [seededAll, setSeededAll] = createSignal(false)

  createEffect(
    () => ({
      seeded: seededAll(),
      initial: props.initialTools,
      names: allNames(),
    }),
    ({ seeded, initial, names }) => {
      if (seeded || initial?.length) return
      if (names.length === 0) return
      setSel([...names])
      setSeededAll(true)
    }
  )

  const toggle = (name: string) =>
    setSel((s) =>
      s.includes(name) ? s.filter((x) => x !== name) : [...s, name]
    )

  const save = () => {
    const all = allNames()
    if (all.length === 0) return
    const isAll =
      sel().length === all.length && all.every((t) => sel().includes(t))
    const tools = isAll ? [] : sel()
    updateTools
      .mutate({ keyId: props.keyId, tools })
      .then(() => props.onSaved?.(tools))
      .catch(() => {})
  }

  return (
    <div>
      <ToolPicker
        tools={allTools()}
        selected={(n) => sel().includes(n)}
        onToggle={toggle}
      />
      <div class="mt-2 flex justify-end">
        <Button
          size="sm"
          disabled={updateTools.isPending || allNames().length === 0}
          onClick={save}
        >
          <T>Save</T>
        </Button>
      </div>
    </div>
  )
}

export default GraphKeyToolEditor
