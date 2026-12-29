import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { ChevronDown16Regular, ChevronUp16Regular, Dismiss16Regular, ShieldCheckmark16Regular } from '@fluentui/react-icons'
import type { ReadFault, StudioController } from './controller.ts'
import { parseDetail, type Detail } from './detail.ts'
import './detail.css'

type Props = { controller: StudioController, traceLogId: string, investigationRef: string }
type Field = 'messageBlock' | 'exceptionDetails'
type Panel = { field: Field } & (
  { state: 'pending' } | { state: 'loaded', detail: Detail, token: number } | { state: 'failed', fault: ReadFault }
)
const labels = { messageBlock: 'Trace messages', exceptionDetails: 'Exception' } as const
const failures: Record<number, string> = {
  403: 'You no longer have permission to read this field.',
  404: 'This trace may have expired. Return to results and open a fresh investigation.',
  409: 'The investigation has changed or expired. Return to results and open it again.',
  410: 'The investigation has expired. Return to results and open it again.',
  429: 'Dataverse has paused detail reads.',
  503: 'Protected text is temporarily unavailable.',
  504: 'The detail request timed out.'
}

function Failure({ fault, retry }: { fault: ReadFault, retry: () => void }) {
  const [wait, setWait] = useState(fault.retryAfterSeconds ?? 0)
  useEffect(() => {
    if (!fault.retryAfterSeconds) return
    const until = Date.now() + fault.retryAfterSeconds * 1000
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setWait(seconds)
      if (!seconds) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [fault])
  return (
    <div className="di-feedback">
      <span role="status">{failures[fault.status] ?? 'Could not safely load this field.'}</span>
      {wait > 0 && <span>Try again in {wait} s</span>}
      {![403, 404, 409, 410].includes(fault.status) &&
        <Button size="small" disabled={wait > 0} onClick={retry}>Retry</Button>}
    </div>
  )
}

// Highlight only the active occurrence. A one-character query in a large field
// must not create a separate DOM node for every character.
function MaskedText({ field, text }: { field: Field, text: string }) {
  const [wrap, setWrap] = useState(true)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const marker = useRef<HTMLElement>(null)
  const positions = useMemo(() => {
    const found: number[] = []
    if (query) for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) found.push(i)
    return found
  }, [query, text])
  const offset = positions[index]
  useLayoutEffect(() => {
    const target = marker.current
    const pane = target?.parentElement
    if (!target || !pane) return
    const rect = target.getBoundingClientRect(), frame = pane.getBoundingClientRect()
    pane.scrollTop += rect.top - frame.top - frame.height / 2
    pane.scrollLeft += rect.left - frame.left - 24
  }, [offset, query, wrap])
  function move(step: number) {
    if (positions.length) setIndex(current => (current + step + positions.length) % positions.length)
  }
  return (
    <>
      <div className="di-tools">
        <input type="search" aria-label="Find in masked text" autoComplete="off" spellCheck={false}
          placeholder="Find exact text" value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1) }
            if (event.key === 'Escape' && query) event.stopPropagation()
          }} />
        <output aria-live="polite">{query && (positions.length ? (index + 1) + ' of ' + positions.length : 'No matches')}</output>
        <Button size="small" icon={<ChevronUp16Regular />} aria-label="Previous occurrence"
          disabled={positions.length < 2} onClick={() => move(-1)} />
        <Button size="small" icon={<ChevronDown16Regular />} aria-label="Next occurrence"
          disabled={positions.length < 2} onClick={() => move(1)} />
        <label><input type="checkbox" checked={wrap} onChange={event => setWrap(event.target.checked)} />Wrap lines</label>
      </div>
      <pre role="region" tabIndex={0} aria-label={'Masked ' + labels[field].toLowerCase()} data-wrap={wrap}>{offset === undefined ? text : <>
        {text.slice(0, offset)}<mark ref={marker}>{text.slice(offset, offset + query.length)}</mark>{text.slice(offset + query.length)}
      </>}</pre>
    </>
  )
}

function LoadedField({ detail }: { detail: Detail }) {
  const { constructorStart, constructorDurationMs, value, field } = detail
  return (
    <div className="di-loaded">
      <div className="di-timing">
        <span>Constructor start <strong>{constructorStart ? constructorStart.slice(0, -1).replace('T', ' ') + ' UTC' : 'Unknown'}</strong></span>
        <span>Constructor duration <strong>{constructorDurationMs === null ? 'Unknown' : constructorDurationMs + ' ms'}</strong></span>
      </div>
      <div role="status">
        {value.state === 'absent' ? (field === 'messageBlock' ? 'No trace messages were recorded.' : 'No exception details were recorded.') :
          value.state === 'unavailable' ? 'This field is unavailable. Its contents are unknown.' :
          value.text === '' ? 'The recorded field is empty.' : 'Masked ' + labels[field].toLowerCase()}
        {value.truncated && <strong> Studio truncated this field at its display limit.</strong>}
      </div>
      {field === 'messageBlock' && value.state === 'masked' &&
        <p>Dataverse may have truncated earlier trace lines. The remaining lines are in source order.</p>}
      {value.state === 'masked' && value.text && <MaskedText field={field} text={value.text} />}
    </div>
  )
}

export function DetailInspector({ controller, traceLogId, investigationRef }: Props) {
  const [panel, setPanel] = useState<Panel | null>(null)
  const revision = useRef(0)
  const trigger = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => () => {
    revision.current++
    controller.workspace.clearDetail()
  }, [controller, traceLogId, investigationRef])

  function hide() {
    revision.current++
    controller.workspace.clearDetail()
    setPanel(null)
    trigger.current?.focus({ preventScroll: true })
  }

  async function load(field: Field) {
    const token = ++revision.current
    const session = controller.workspace.signal
    const current = () => revision.current === token && !session.aborted
    setPanel({ field, state: 'pending' })
    let outcome: Panel | undefined
    try {
      await controller.postTrace({ operation: 'details', body: { traceLogId, investigationRef, field } }, body => {
        if (!current()) return
        const detail = parseDetail(body)
        if (detail.traceLogId === traceLogId && detail.investigationRef === investigationRef && detail.field === field)
          outcome = { field, state: 'loaded', detail, token }
      }, fault => { outcome = { field, state: 'failed', fault } })
    } catch {
      // Do not echo transport or validation errors, which can include response text.
    }
    if (current()) setPanel(outcome ?? { field, state: 'failed', fault: { status: 502 } })
  }

  return (
    <section className="di-inspector" aria-label="Protected details">
      <div className="di-head">
        <span className="ds-kicker"><ShieldCheckmark16Regular />Protected details</span>
        <div className="di-fields">
          {(['messageBlock', 'exceptionDetails'] as const).map(field =>
            <Button key={field} size="small" aria-pressed={panel?.field === field}
              onClick={event => { trigger.current = event.currentTarget; void load(field) }}>{labels[field]}</Button>)}
          {panel && <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={hide}>Hide details</Button>}
        </div>
      </div>
      {!panel && <p>Choose a field to load its masked text for this execution.</p>}
      {panel?.state === 'pending' && <div className="di-feedback" role="status">
        <Spinner size="tiny" />Loading masked {labels[panel.field].toLowerCase()}…
      </div>}
      {panel?.state === 'failed' && <Failure fault={panel.fault} retry={() => void load(panel.field)} />}
      {panel?.state === 'loaded' && <LoadedField key={panel.token} detail={panel.detail} />}
    </section>
  )
}
