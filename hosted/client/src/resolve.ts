import type { StudioController, TraceRequest } from './controller.ts'
import { mergeEvidence, type Evidence, type TraceRow } from './evidence.ts'
import type { TraceTarget } from './links.ts'
import type { ActiveScope } from './types.ts'

// Keep both reads private until the requested row is present in the expansion.
// An unavailable link must never populate the inspector with a nearby match.
export async function readTarget(controller: StudioController, active: ActiveScope,
  target: TraceTarget | null, signal: AbortSignal, source: 'links' | 'bookmarks') {
  if (!target || target.profileKey !== active.profileKey || target.organizationId !== active.organizationId ||
      !controller.hasFeature(source)) throw new Error()

  async function read(request: TraceRequest, selected?: TraceRow): Promise<Evidence> {
    let evidence: Evidence | null = null
    for (;;) {
      signal.throwIfAborted()
      let page: unknown
      await controller.postTrace(request, body => { page = body }, () => { page = undefined })
      signal.throwIfAborted()
      evidence = mergeEvidence(evidence, page, selected)
      if (!evidence.nextCursor || evidence.retrievalState === 'partial' || evidence.exceptionState === 'partial')
        return evidence
      request = { operation: 'pages', view: selected ? 'correlation' : 'search',
        body: { cursor: evidence.nextCursor }, revision: evidence.requestRevision, readRef: evidence.readRef }
    }
  }

  // A tab bookmark is not a shared link. Submit only the exact search key,
  // independently of sharing, then check membership before releasing either read.
  const search = await read(source === 'links' ? { operation: 'resolve', body: target } :
    { operation: 'searches', body: { kind: 'traceLogId', id: target.traceLogId } })
  const [hit] = search.rows
  if (search.retrievalState !== 'complete' || search.rows.length !== 1 ||
      hit.traceLogId !== target.traceLogId || hit.correlationId !== target.correlationId) throw new Error()
  const request = { operation: 'investigations' as const, body: { searchRef: search.readRef, hitId: hit.traceLogId } }
  const investigation = await read(request, hit)
  if (investigation.generation !== search.generation || !investigation.rows.some(row => row.traceLogId === hit.traceLogId)) throw new Error()
  return { search, investigation, hit, request }
}
