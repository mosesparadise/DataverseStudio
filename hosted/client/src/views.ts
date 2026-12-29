import { closed, guid, handle, integer, utc } from './evidence.ts'
import type { SearchTemplate } from './controller.ts'

export type ViewCommand =
  | { action: 'list' }
  | { action: 'save', name: string, query: SearchTemplate }
  | { action: 'rename', id: string, name: string }
  | { action: 'open' | 'delete', id: string }

type ViewResult = { views: { id: string, name: string }[] } | { query: SearchTemplate }
const text = (value: unknown, limit: number) => typeof value === 'string' &&
  value.length > 0 && [...value].length <= limit && !/\p{Cc}/u.test(value)

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('Invalid view')
}

// Re-validate the template before writing it into form controls or dispatching a new read.
export function parseView(action: ViewCommand['action'], value: unknown): ViewResult {
  if (action !== 'open') {
    closed(value, ['views'])
    const { views } = value as { views: { id: string, name: string }[] }
    requireValid(Array.isArray(views) && views.length <= 20)
    for (const view of views) {
      closed(view, ['id', 'name'])
      requireValid(handle(view.id) && text(view.name, 60) && view.name.trim())
    }
    requireValid(new Set(views.map(view => view.id)).size === views.length)
    return { views }
  }
  closed(value, ['query'])
  const { query } = value as { query: SearchTemplate }
  if (query.kind !== 'createdOn') {
    closed(query, ['kind', 'id'])
    requireValid(['traceLogId', 'correlationId', 'requestId'].includes(query.kind))
    guid(query.id)
    return { query }
  }
  const optional = Object.hasOwn(query, 'predicates') ? ['predicates'] : []
  if ('minutes' in query) {
    closed(query, ['kind', 'minutes', ...optional])
    requireValid([15, 60, 360, 1440].includes(query.minutes))
  } else {
    closed(query, ['kind', 'from', 'to', ...optional])
    const elapsed = Date.parse(query.to) - Date.parse(query.from)
    requireValid(utc(query.from) && utc(query.to) && elapsed > 0 && elapsed <= 86_400_000)
  }
  const fields = query.predicates
  if (optional.length) {
    requireValid(fields && typeof fields === 'object' && !Array.isArray(fields))
    for (const [key, criterion] of Object.entries(fields)) {
      switch (key) {
        case 'stepId': guid(criterion); break
        case 'classPrefix': requireValid(text(criterion, 256)); break
        case 'message': case 'primaryTable': requireValid(text(criterion, 128)); break
        case 'minDurationMs': case 'minDepth': case 'maxDepth':
          requireValid(typeof criterion === 'number' && integer(criterion, key === 'minDurationMs' ? 0 : 1))
          break
        case 'mode': requireValid(criterion === 'synchronous' || criterion === 'asynchronous'); break
        case 'exceptionPresence': requireValid(criterion === 'present' || criterion === 'absent'); break
        default: throw new Error('Unknown criterion')
      }
    }
    requireValid(!fields.minDepth || !fields.maxDepth || fields.minDepth <= fields.maxDepth)
  }
  return { query }
}
