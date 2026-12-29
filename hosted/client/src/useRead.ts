import { useEffect, useRef, useState } from 'react'
import type { ReadFault, StudioController, TraceRequest } from './controller.ts'
import { mergeEvidence, type Evidence, type TraceRow } from './evidence.ts'

type Start = Extract<TraceRequest, { operation: 'searches' | 'investigations' }>
type Job = {
  request: Start
  hit?: TraceRow
  evidence: Evidence | null
  running: boolean
  cancelled?: boolean
  status?: number
  retryAt?: number
}

// Each panel owns a separate job. An explicit restart repeats the original
// query, including its frozen UTC window. A resume keeps the server revision.
export function useRead(controller: StudioController, view: 'search' | 'correlation') {
  const [job, setJob] = useState<Job | null>(null)
  const epoch = useRef(0)
  function stop() {
    epoch.current++
    controller.workspace.cancel(view)
  }
  useEffect(() => stop, [controller, view])

  async function run(start: Job) {
    if (start.retryAt && start.retryAt > Date.now()) return
    stop()
    const turn = epoch.current
    const { request, hit } = start
    let evidence = start.evidence
    setJob({ request, hit, evidence, running: true })
    while (turn === epoch.current) {
      const next: TraceRequest = evidence?.nextCursor ? {
        operation: 'pages', view, body: { cursor: evidence.nextCursor },
        revision: evidence.requestRevision, readRef: evidence.readRef
      } : request
      const result: { body?: unknown, fault?: ReadFault } = {}
      const requestStart = performance.now()
      await controller.postTrace(next, body => { result.body = body }, fault => { result.fault = fault })
      performance.clearMeasures('studio.read')
      performance.measure('studio.read', { start: requestStart })
      if (turn !== epoch.current || controller.workspace.signal.aborted) return
      if (result.fault) {
        const { status, retryAfterSeconds } = result.fault
        setJob({ request, hit, evidence: status === 404 ? null : evidence, running: false, status,
          retryAt: retryAfterSeconds ? controller.retryAt : undefined })
        return
      }
      try {
        const start = performance.now()
        evidence = mergeEvidence(evidence, result.body, hit)
        performance.clearMeasures('studio.normalize')
        performance.measure('studio.normalize', { start })
      } catch {
        setJob({ request, hit, evidence, running: false, status: 422 })
        return
      }
      const running = !!evidence.nextCursor && evidence.retrievalState !== 'partial' && evidence.exceptionState !== 'partial'
      setJob({ request, hit, evidence, running })
      if (!running) return
    }
  }

  return {
    job,
    restore(request: Start, evidence: Evidence, hit?: TraceRow) {
      stop()
      setJob({ request, evidence, hit, running: false })
    },
    start(request: Start, hit?: TraceRow) { void run({ request, hit, running: true, evidence: null }) },
    cancel() {
      stop()
      setJob(current => current && { ...current, running: false, cancelled: true, status: undefined })
    },
    reset() { stop(); setJob(null) },
    resume() { if (job) void run(job) },
    restart() { if (job) void run({ ...job, evidence: null }) }
  }
}
