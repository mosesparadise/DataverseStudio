export type LineKind = 'error' | 'warning' | 'info' | 'debug' | 'frame' | 'inner' | 'boundary' | 'meta' | 'plain'

// Only inspect recognizable prefixes. The viewer renders the original lines as text.
const timestamp = /^\[?(?:[+-]\d+(?:\.\d+)?\s*ms|(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:\d\d)?)\]?\s*/i
const inner = /^(?:--->|inner\s*(?:exception|fault)\s*:)/i
const frame = /^at\s+\S+\(/
const header = /^([\w.+]*Exception(?:`\d+\[[^\]]+\]|<[^>]+>)?)\s*(?::|$)/
const errorCode = /^(?:error\s*code|code|hresult)\s*[:=]\s*(0x[\da-f]+|-?\d+)\b/i

function content(text: string) {
  return text.trim().replace(timestamp, '')
}

export function classifyLine(text: string): LineKind {
  const line = content(text)
  if (inner.test(line)) return 'inner'
  if (/^(?:---|stack\s*trace\s*:|server stack trace:)/i.test(line)) return 'boundary'
  if (frame.test(line)) return 'frame'
  if (errorCode.test(line) ||
    /^(?:MessageName|PrimaryEntityName|CorrelationId|RequestId|ActivityId|Depth|Stage|Source|Timestamp)\s*[:=]/i.test(line)) return 'meta'
  if (/^\[?(?:error|err|fatal)(?:\]|:|\s)/i.test(line) || header.test(line) ||
    /^(?:unhandled exception|exception\s*(?:type|details))\s*:/i.test(line)) return 'error'
  if (/^\[?warn(?:ing)?(?:\]|:|\s)/i.test(line)) return 'warning'
  if (/^\[?(?:info(?:rmation)?|inf)(?:\]|:|\s)/i.test(line)) return 'info'
  if (/^\[?(?:debug|dbg|trace|verbose)(?:\]|:)/i.test(line) || /^(?:DEBUG|DBG|TRACE)\s/.test(line)) return 'debug'
  return 'plain'
}

// An inner error has its own message. Never attach that message to the outer type.
export function exceptionSummary(lines: readonly string[]) {
  let type: string | null = null
  let message: string | null = null
  let code: string | null = null
  let inStack = false
  for (const text of lines) {
    const line = content(text)
    code ??= errorCode.exec(line)?.[1] ?? null
    if (inner.test(line) || frame.test(line)) inStack = true
    if (inStack || (type && message)) continue
    const label = /^(?:unhandled exception|exception(?:\s*(?:type|details))?|error|message)\s*:\s*/i.exec(line)
    const body = line.slice(label?.[0].length ?? 0)
    const match = header.exec(body)
    if (match && type && match[1] !== type) break
    if (match) type = match[1]
    if (!match && (!label || /^exception\s*type/i.test(label[0]))) continue
    const value = body.slice(match?.[0].length ?? 0).trim()
    if (value && !/^\[masked\]$/i.test(value)) message ??= value
  }
  return { type, message, code }
}
