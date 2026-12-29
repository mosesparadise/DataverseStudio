import { closed, guid } from './evidence.ts'

export type TraceTarget = {
  profileKey: string
  organizationId: string
  traceLogId: string
  correlationId: string | null
}

const maxFragmentLength = '#trace/'.length + 40 + 3 * (1 + 36)

function canonical(origin: string, target: TraceTarget): TraceTarget {
  const url = new URL(origin)
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== origin || (url.protocol !== 'https:' && !local)) throw new Error()
  closed(target, ['profileKey', 'organizationId', 'traceLogId', 'correlationId'])
  const { profileKey, organizationId, traceLogId, correlationId } = target
  if (typeof profileKey !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(profileKey)) throw new Error()
  return {
    profileKey, organizationId: guid(organizationId), traceLogId: guid(traceLogId),
    correlationId: correlationId === null ? null : guid(correlationId)
  }
}

// Fragments keep identifiers out of HTTP requests. They never convey authorization.
export function traceLink(origin: string, target: TraceTarget): string {
  try {
    const { profileKey, organizationId, traceLogId, correlationId } = canonical(origin, target)
    return origin + '/#trace/' + profileKey + '/' + organizationId + '/' + traceLogId +
      (correlationId === null ? '' : '/' + correlationId)
  } catch {
    throw new Error('Invalid trace link')
  }
}

export function parseLink(origin: string, input: string): TraceTarget | null {
  try {
    // Match the raw string before a URL parser can discard userinfo, dot segments,
    // empty query delimiters or whitespace. There are no percent-encoded fields.
    if (typeof input !== 'string') return null
    const hash = input.startsWith(origin + '/') ? input.slice(origin.length + 1) : input
    if (!hash.startsWith('#trace/') || hash.length > maxFragmentLength) return null
    const parts = hash.split('/')
    if (parts.length !== 4 && parts.length !== 5) return null
    const [, profileKey, organizationId, traceLogId, correlationId = null] = parts
    return canonical(origin, { profileKey, organizationId, traceLogId, correlationId })
  } catch {
    return null
  }
}

export function distinctGroups(a: TraceTarget, b: TraceTarget) {
  return a.profileKey === b.profileKey && a.organizationId === b.organizationId && a.traceLogId !== b.traceLogId &&
    (a.correlationId === null || a.correlationId !== b.correlationId)
}
