import { closed, guid, handle, integer, utc } from './evidence.ts'

type Value =
  | { state: 'masked' | 'synthetic', text: string, truncated: boolean }
  | { state: 'absent' | 'unavailable', text: null, truncated: false }

export type Detail = {
  generation: string
  requestRevision: number
  investigationRef: string
  traceLogId: string
  field: 'messageBlock' | 'exceptionDetails'
  value: Value
  constructorStart: string | null
  constructorDurationMs: number | null
  diagnosticRef: string
}

// Mirror DiagnosticPolicy.MaskedField. A label alone cannot make a value safe.
const maskedLines = new Set(['', '[masked]', 'Info: [masked]', 'Warning: [masked]', 'Error: [masked]'])

// The controller checks the selected identity, generation and revision. Validate
// the closed payload separately, before passing any diagnostic text to React.
export function parseDetail(body: unknown, samples = false): Detail {
  closed(body, ['generation', 'requestRevision', 'investigationRef', 'traceLogId', 'field',
    'value', 'constructorStart', 'constructorDurationMs', 'diagnosticRef'])
  const d = body as Detail
  guid(d.traceLogId)
  const v = d.value
  closed(v, ['state', 'text', 'truncated'])
  if (!handle(d.generation) || !handle(d.investigationRef) || !handle(d.diagnosticRef)
    || !integer(d.requestRevision, 1) || (d.field !== 'messageBlock' && d.field !== 'exceptionDetails')
    || (d.constructorStart !== null && !utc(d.constructorStart))
    || (d.constructorDurationMs !== null && !integer(d.constructorDurationMs, 0))
    || ((v.state === 'masked' || (samples && v.state === 'synthetic'))
      ? typeof v.text !== 'string' || v.text.length > 100_000 || typeof v.truncated !== 'boolean'
      : (v.state !== 'absent' && v.state !== 'unavailable') || v.text !== null || v.truncated !== false))
    throw new Error('Invalid protected field')
  if (v.state === 'masked' && !v.text.split('\n').every(line => maskedLines.has(line)))
    throw new Error('Invalid protected field')
  return d
}
