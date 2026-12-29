import { useEffect, useState } from 'react'
import { startAnalysis } from './analysis.ts'
import type { Graph } from './graph.ts'
import type { Evidence } from './evidence.ts'
import type { Workspace } from './workspace.ts'

// Only analyze rows actually seen in this expansion. Pinned search hits are
// displayed separately until observed. Local sort and visibility never enter here.
export function useAnalysis(workspace: Workspace, organizationId: string,
  evidence: Evidence | null, hitId: string | null, complete: boolean) {
  const [last, setLast] = useState<{
    evidence: Evidence, hitId: string, complete: boolean, organizationId: string, graph: Graph | null
  } | null>(null)
  useEffect(() => {
    setLast(null)
    if (!hitId || !evidence || evidence.readKind !== 'investigation' ||
      !evidence.rows.some(row => row.traceLogId === hitId)) return
    const { generation, readRef, rows } = evidence
    return startAnalysis(workspace, { organizationId, generation, readRef, hitId, rows, complete },
      graph => setLast({ evidence, hitId, complete, organizationId, graph }))
  }, [workspace, organizationId, evidence, hitId, complete])

  return last && last.evidence === evidence && last.hitId === hitId && last.organizationId === organizationId &&
    last.complete === complete ? last.graph : undefined
}
