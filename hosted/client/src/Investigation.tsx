import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@fluentui/react-components'
import {
  ArrowLeft16Regular, ArrowNext16Regular, ChevronDown16Regular, ChevronUp16Regular,
  FullScreenMaximize16Regular, FullScreenMinimize16Regular, Pin16Regular,
  ZoomIn16Regular, ZoomOut16Regular
} from '@fluentui/react-icons'
import { Divider } from './Divider.tsx'
import { Waterfall } from './Waterfall.tsx'
import { ExecutionList, OperationTree } from './OperationViews.tsx'
import type { Evidence, TraceRow } from './evidence.ts'
import type { Graph, Operation } from './graph.ts'
import './investigation.css'

type Props = {
  graph?: Graph | null
  hits: TraceRow[]
  hit: TraceRow
  investigation: Evidence | null
  close: () => void
  focus: boolean
  setFocus: (focus: boolean) => void
  inspector: (row: TraceRow) => ReactNode
}

const duration = (ms: number | null) => ms === null ? 'Unknown' : ms.toLocaleString('en-US') + ' ms'
const start = (row: TraceRow) => row.executionStart ? Date.parse(row.executionStart) : Infinity
const views = ['Waterfall', 'Operation tree', 'Executions'] as const

function Timing({ graph }: { graph: Graph }) {
  const { metrics } = graph
  return <div className="iv-timing" role="group" aria-label="Observed timing">
    <span>Observed span <b>{duration(metrics.spanMs)}</b></span>
    <span>Covered <b>{duration(graph.coveredMs)}</b></span>
    <span>Uncovered <b>{duration(graph.gapMs)}</b></span>
    <span>Longest execution <b>{duration(metrics.longestMs)}</b></span>
    <span>Summed durations <b>{duration(graph.sumMs)}</b></span>
    <span>Timed rows <b>{metrics.timed} of {metrics.count}</b></span>
    <span>Exceptions <b>{graph.complete && metrics.exceptions !== null ? metrics.exceptions : metrics.knownExceptions + ' known · total unknown'}</b></span>
  </div>
}

function Caller({ op, byId, visit, back, missingHit }: {
  missingHit: boolean
  op?: Operation, byId: Map<string, TraceRow>, visit: (id: string) => void, back?: () => void
}) {
  const evidence = useRef<HTMLElement>(null)
  const parent = op?.parentId
  const choices = parent ? [parent] : op?.candidates ?? []
  return <section aria-label="Caller evidence" className="iv-reason" ref={evidence} tabIndex={-1}>
    <span><strong>{op?.evidence === 'root' ? 'Top level' : parent ?
      op?.evidence === 'inferred' ? 'Inferred caller' : 'Reported caller' : 'Caller unresolved'}</strong>
      {' · '}{op?.reason ?? (missingHit
        ? 'The selected match has not arrived in the investigation. The group is incomplete.'
        : 'No relationship evidence is available for this execution.')}</span>
    {choices.length > 0 && <div className="iv-candidates">
      {!parent && <span>Possible callers</span>}
      {choices.map(id => <button key={id} type="button" onClick={() => {
        evidence.current?.focus({ preventScroll: true })
        visit(id)
      }}>
        {byId.get(id)?.typeName ?? 'Unknown class'} · {id.slice(0, 8)}…{id.slice(-4)}
      </button>)}
    </div>}
    {back && <button onClick={() => {
      evidence.current?.focus({ preventScroll: true })
      back()
    }}>Return to selection</button>}
  </section>
}

export function Investigation({ hits, hit, investigation, close, graph, focus, setFocus, inspector }: Props) {
  const [inspected, inspect] = useState(hit.traceLogId)
  const [previous, remember] = useState<string | null>(null)
  const [view, setView] = useState<typeof views[number]>('Waterfall')
  const [zoom, setZoom] = useState(1)
  const [query, setQuery] = useState('')
  const [metrics, showMetrics] = useState(true)
  const [height, setHeight] = useState(326)
  const panel = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const { matchIds, pinned, byId, ordered, matches, exceptions, requests } = useMemo(() => {
    const matchIds = new Set(hits.map(row => row.traceLogId))
    const rows = investigation?.rows ?? []
    const byId = new Map(rows.map(row => [row.traceLogId, row]))
    const pinned = new Set<string>()
    for (const row of hits) {
      if (byId.has(row.traceLogId)) continue
      byId.set(row.traceLogId, row)
      pinned.add(row.traceLogId)
    }
    const ordered = graph ? [...graph.order, ...pinned].map(id => byId.get(id)!) : Array.from(byId.values())
    const matches = ordered.filter(row => matchIds.has(row.traceLogId))
    const exceptions = ordered.filter(row => row.hasException === true).sort((a, b) =>
      (b.depth ?? 0) - (a.depth ?? 0) || start(a) - start(b) || a.traceLogId.localeCompare(b.traceLogId))
    const requests = new Set(ordered.flatMap(row => row.requestId ? [row.requestId] : [])).size
    return { matchIds, pinned, byId, ordered, matches, exceptions, requests }
  }, [hits, investigation, graph])
  const current = byId.get(inspected)
  const needle = query.toLowerCase().trim()
  const visible = useMemo(() => needle ? ordered.filter(row => [
    row.typeName, row.traceLogId, row.requestId, row.primaryTable, row.message, row.mode
  ].some(value => value?.toLowerCase().includes(needle))) : ordered, [needle, ordered])
  const op = graph?.operations.find(item => item.executions.includes(inspected))

  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
    if (panel.current && panel.current.getBoundingClientRect().top > window.innerHeight - 210)
      panel.current.scrollIntoView({ block: 'start' })
  }, [hit.traceLogId])
  useLayoutEffect(() => {
    const area = scroll.current
    const selected = area?.querySelector<HTMLElement>('[data-trace-id="' + inspected + '"]')
    if (!area || !selected) return
    // Move only the diagram's own scrollport, never the result list or page.
    function reveal(area: HTMLElement, selected: HTMLElement) {
      const rect = selected.getBoundingClientRect(), pane = area.getBoundingClientRect()
      const header = area.querySelector('.wf-head, thead')
      const inset = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0
      if (rect.top < pane.top + inset || rect.bottom > pane.bottom)
        area.scrollTop += rect.top - pane.top - inset - Math.max(0, (pane.height - inset - rect.height) / 2)
    }
    reveal(area, selected)
    // Off-screen rows start at estimated heights. Recheck after layout and on pane resize.
    const observer = new ResizeObserver(() => reveal(area, selected))
    observer.observe(area)
    observer.observe(selected)
    return () => observer.disconnect()
  }, [inspected, view, graph, needle, height, focus])

  const select = useCallback((id: string) => {
    remember(null)
    inspect(id)
  }, [])
  function advance(rows: TraceRow[]) {
    const at = rows.findIndex(row => row.traceLogId === inspected)
    setQuery('')
    select(rows[(at + 1) % rows.length].traceLogId)
  }
  function toggleFocus() {
    setFocus(!focus)
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }))
  }
  const props = { graph, rows: visible, selected: inspected, matchIds, pinned, select }
  return (
    <section className="tr-panel tr-investigation" data-testid="investigation" aria-label="Investigation" tabIndex={-1}
      ref={panel} onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (focus) toggleFocus()
          else close()
        }
      }}>
      <header className="tr-invest-head">
        <div className="tr-line">
          <Button appearance="subtle" icon={<ArrowLeft16Regular />} onClick={close}>Back to results</Button>
          <div className="iv-actions">
            <Button size="small" icon={<ArrowNext16Regular />} onClick={() => advance(matches)}
              disabled={matches.length === 1 && inspected === hit.traceLogId}>Next match</Button>
            <Button size="small" onClick={() => advance(exceptions)}
              disabled={!exceptions.length || (exceptions.length === 1 && exceptions[0].traceLogId === inspected)}>
              Next exception</Button>
            <Button size="small" icon={focus ? <FullScreenMinimize16Regular /> : <FullScreenMaximize16Regular />}
              onClick={toggleFocus}>{focus ? 'Exit focus' : 'Focus'}</Button>
          </div>
        </div>
        <div className="iv-title">
          <h2>{hit.correlationId ? 'Correlation investigation' : 'Isolated trace'}</h2>
          {hit.correlationId ? <code>{hit.correlationId}</code> : <p>No usable correlation ID was recorded.</p>}
        </div>
        <div className="tr-meta">
          <span><b>{matchIds.size}</b> original {matchIds.size === 1 ? 'match' : 'matches'}</span>
          <span><b>{byId.size - matchIds.size}</b> context rows</span>
          <span><b>{requests}</b> request IDs</span>
          <Button appearance="subtle" size="small" icon={metrics ? <ChevronUp16Regular /> : <ChevronDown16Regular />}
            aria-expanded={metrics} onClick={() => showMetrics(!metrics)}>{metrics ? 'Hide metrics' : 'Show metrics'}</Button>
        </div>
        {graph && metrics && <Timing graph={graph} />}
        {graph === null && <p role="status">Timing analysis unavailable. Trace summaries are still accessible.</p>}
        {pinned.size > 0 && <p className="tr-pin-note">
          <Pin16Regular />Pinned matches come from the search and are missing from the investigation so far.
        </p>}
      </header>
      <div className="iv-tools">
        <div role="group" aria-label="Investigation view" className="iv-modes">
          {views.map(label => <button key={label} aria-pressed={view === label} onClick={() => setView(label)}>{label}</button>)}
        </div>
        <input type="search" aria-label="Filter executions" placeholder="Filter executions" autoComplete="off"
          value={query} onChange={e => setQuery(e.target.value)} />
        {view === 'Waterfall' && <div className="iv-actions">
          <Button size="small" aria-label="Zoom out" disabled={zoom === 1} onClick={() => setZoom(zoom / 2)} icon={<ZoomOut16Regular />} />
          <output aria-label="Timeline zoom">{zoom * 100}%</output>
          <Button size="small" aria-label="Zoom in" disabled={zoom === 8} onClick={() => setZoom(zoom * 2)} icon={<ZoomIn16Regular />} />
          <Button size="small" onClick={() => {
            setZoom(1)
            if (scroll.current) scroll.current.scrollLeft = 0
          }}>Fit</Button>
        </div>}
      </div>
      {needle && <div className="iv-filter" role="status">Showing {visible.length} of {ordered.length} executions.
        {' '}Evidence uses all retrieved rows. <button onClick={() => setQuery('')}>Clear filter</button></div>}
      <div className="iv-scroll" ref={scroll} style={{ height }} role="region" aria-label={view + ' view'} tabIndex={0}>
        {view === 'Waterfall' ? <Waterfall {...props} zoom={zoom} /> :
          view === 'Operation tree' ? <OperationTree {...props} /> : <ExecutionList {...props} />}
      </div>
      <Divider label="Graph height" horizontal min={180} max={740} value={height} onChange={setHeight} />
      {current ? <>
        <Caller op={op} missingHit={pinned.has(hit.traceLogId)} byId={byId} visit={id => { remember(previous ?? inspected); inspect(id); setQuery('') }}
          back={previous && byId.has(previous) ? () => { select(previous); setQuery('') } : undefined} />
        {!current.requestId && <div className="iv-reason">No request ID was recorded. This execution is shown as a separate operation.</div>}
        {inspector(current)}
      </> : <p className="iv-empty" role="status">Selected trace unavailable. Select an execution to inspect it.</p>}
    </section>
  )
}
