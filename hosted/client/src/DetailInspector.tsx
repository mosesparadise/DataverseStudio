import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { FullScreenMaximize16Regular, FullScreenMinimize16Regular, Dismiss16Regular, ShieldCheckmark16Regular } from '@fluentui/react-icons'
import type { ReadFault, StudioController } from './controller.ts'
import { parseDetail, type Detail } from './detail.ts'
import { DiagnosticText, initialView } from './DiagnosticText.tsx'
import './detail.css'

type Props = { controller: StudioController, traceLogId: string, investigationRef: string, plugin: string }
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

export function DetailInspector({ controller, traceLogId, investigationRef, plugin }: Props) {
  const [panel, setPanel] = useState<Panel | null>(null)
  const revision = useRef(0)
  const samples = controller.hasFeature('samples')
  const [expanded, setExpanded] = useState(false)
  const [view, update] = useState(initialView)
  const position = useRef({ progress: 0, left: 0, follow: false })
  const section = useRef<HTMLElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const focusAfter = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (focusAfter.current) {
      section.current?.querySelector<HTMLButtonElement>(focusAfter.current)?.focus({ preventScroll: true })
      focusAfter.current = null
    }
    if (panel?.state === 'loaded' && !expanded) {
      section.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [expanded, panel])
  useLayoutEffect(() => () => {
    revision.current++
    controller.workspace.clearDetail()
  }, [controller, traceLogId, investigationRef])

  function hide() {
    revision.current++
    controller.workspace.clearDetail()
    focusAfter.current = '[data-field="' + panel?.field + '"]'
    if (expanded) dialog.current?.close()
    setExpanded(false)
    setPanel(null)
    update(initialView)
    position.current = { progress: 0, left: 0, follow: false }
  }

  function toggle() {
    if (expanded) dialog.current?.close()
    else dialog.current?.showModal()
    focusAfter.current = expanded && panel?.state !== 'loaded'
      ? '[data-field="' + panel?.field + '"]' : '[data-resize]'
    setExpanded(!expanded)
  }

  async function load(field: Field) {
    const token = ++revision.current
    const session = controller.workspace.signal
    const current = () => revision.current === token && !session.aborted
    position.current = { progress: 0, left: 0, follow: false }
    update({ ...initialView, wrap: view.wrap, source: view.source })
    setPanel({ field, state: 'pending' })
    let outcome: Panel | undefined
    try {
      await controller.postTrace({ operation: 'details', body: { traceLogId, investigationRef, field } }, body => {
        if (!current()) return
        const detail = parseDetail(body, samples)
        if (detail.traceLogId === traceLogId && detail.investigationRef === investigationRef && detail.field === field)
          outcome = { field, state: 'loaded', detail, token }
      }, fault => { outcome = { field, state: 'failed', fault } })
    } catch {
      // Do not echo transport or validation errors, which can include response text.
    }
    if (current()) setPanel(outcome ?? { field, state: 'failed', fault: { status: 502 } })
  }

  const detail = panel?.state === 'loaded' ? panel.detail : null
  const value = detail?.value
  const body = <>
    <div className="di-head">
      <div className="di-title">
        <span className="ds-kicker"><ShieldCheckmark16Regular />{samples ? 'Synthetic diagnostics' : 'Protected details'}</span>
        {expanded && <h2>{plugin}</h2>}
      </div>
      <div className="di-fields">
        {(['messageBlock', 'exceptionDetails'] as const).map(field =>
          <Button key={field} size="small" data-field={field} aria-pressed={panel?.field === field}
            onClick={() => void load(field)}>{labels[field]}</Button>)}
      </div>
      {panel && <div className="di-fields">
        {(expanded || detail) && <Button data-resize size="small" appearance="primary"
          icon={expanded ? <FullScreenMinimize16Regular /> : <FullScreenMaximize16Regular />}
          onClick={toggle}>{expanded ? 'Collapse' : 'Expand'}</Button>}
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={hide}>Hide details</Button>
      </div>}
    </div>
    {!panel && <p>Choose a field to load {samples ? 'the sample text' : 'its masked text'} for this execution.</p>}
    {panel?.state === 'pending' && <div className="di-feedback" role="status">
      <Spinner size="tiny" />Loading {samples ? 'synthetic' : 'masked'} {labels[panel.field].toLowerCase()}…
    </div>}
    {panel?.state === 'failed' && <Failure fault={panel.fault} retry={() => void load(panel.field)} />}
    {detail && value && <>
      <div className="di-timing">
        <span>Constructor start <strong>{detail.constructorStart ? detail.constructorStart.slice(0, -1).replace('T', ' ') + ' UTC' : 'Unknown'}</strong></span>
        <span>Constructor duration <strong>{detail.constructorDurationMs === null ? 'Unknown' : detail.constructorDurationMs + ' ms'}</strong></span>
      </div>
      <div className="di-notice" role="status">
        {value.state === 'absent' ? (detail.field === 'messageBlock' ? 'No trace messages were recorded.' : 'No exception details were recorded.') :
          value.state === 'unavailable' ? 'This field is unavailable. Its contents are unknown.' :
          value.text === '' ? 'The recorded field is empty.' :
          value.state === 'masked' ? 'Masked ' + labels[detail.field].toLowerCase() : ''}
        {value.truncated && <strong> Studio truncated this field at its display limit.</strong>}
        {detail.field === 'messageBlock' && value.state === 'masked' &&
          <p>Dataverse may have truncated earlier trace lines. The remaining lines are in source order.</p>}
      </div>
      {value.text && <DiagnosticText detail={detail} view={view} update={update} position={position} />}
    </>}
  </>

  return <section className="di-inspector" aria-label="Protected details" ref={section}
    onKeyDown={e => {
      if (e.key !== 'Escape') return
      if (expanded) { e.stopPropagation(); e.preventDefault(); toggle() }
      else if (view.query && e.target instanceof HTMLInputElement) e.stopPropagation()
    }}>
    {!expanded && body}
    <dialog ref={dialog} aria-label="Diagnostic reader" onCancel={e => { e.preventDefault(); toggle() }}>
      {expanded && body}
    </dialog>
  </section>
}
