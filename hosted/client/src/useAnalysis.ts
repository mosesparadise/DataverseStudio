import { useEffect, useState } from 'react'
import { startAnalysis } from './analysis.ts'
import type { Graph } from './graph.ts'
import type { Evidence } from './evidence.ts'
import type { Workspace } from './workspace.ts'

// Only analyze rows actually seen in this expansion. Pinned search hits are
// displayed separately until observed. Local sort and visibility never enter here.
export function useAnalysis(workspace: Workspace, organizationId: string,
  evidence: Evidence | null, hitId: string | null, complete: boolean, reading: boolean) {
  const [last, setLast] = useState<{
    evidence: Evidence, hitId: string, complete: boolean, organizationId: string, graph: Graph | null
  } | null>(null)
  useEffect(() => {
    setLast(null)
    if (!hitId || !evidence || evidence.readKind !== 'investigation' ||
      !evidence.rows.some(row => row.traceLogId === hitId)) return
    const { generation, readRef, rows } = evidence
    // Coalesce rapid continuation pages. Paused, cancelled and final snapshots
    // run immediately. A slower in-flight read still exposes partial analysis.
    const analyze = () => startAnalysis(workspace, { organizationId, generation, readRef, hitId, rows, complete },
      graph => setLast({ evidence, hitId, complete, organizationId, graph }))
    if (!reading) return analyze()
    let stop: (() => void) | undefined
    const timer = setTimeout(() => { stop = analyze() }, 200)
    return () => { clearTimeout(timer); stop?.() }
  }, [workspace, organizationId, evidence, hitId, complete, reading])

  return last && last.evidence === evidence && last.hitId === hitId && last.organizationId === organizationId &&
    last.complete === complete ? last.graph : undefined
}
