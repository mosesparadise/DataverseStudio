import type { TraceRow } from './evidence.ts'
import type { Graph } from './graph.ts'

export type ViewProps = {
  rows: TraceRow[]
  graph: Graph | null | undefined
  matchIds: Set<string>
  pinned: Set<string>
  selected: string
  select: (id: string) => void
}
