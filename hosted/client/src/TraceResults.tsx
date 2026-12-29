import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@fluentui/react-components'
import {
  ArrowLeft16Regular, ArrowNext16Regular, CheckmarkCircle16Regular, ChevronRight16Regular,
  DismissCircle16Regular, Layer20Regular, Pin16Regular, QuestionCircle16Regular, Search24Regular,
} from '@fluentui/react-icons'
import type { Evidence, TraceRow } from './evidence.ts'
import type { Graph } from './graph.ts'
import './results.css'

type Props = {
  graph?: Graph | null
  search: Evidence
  investigation: Evidence | null
  selected: string | null
  open: (hitId: string) => void
  close: () => void
}

const mode = { synchronous: 'Synchronous', asynchronous: 'Asynchronous', unknown: 'Unknown mode' }
const kind = { plugin: 'Plug-in', workflowActivity: 'Workflow activity', unknown: 'Unknown operation type' }
const name = (row: TraceRow) => row.typeName ?? 'Unknown class'
const operation = (row: TraceRow) => [row.message, row.primaryTable].filter(Boolean).join(' · ') || 'Unknown operation'
const duration = (ms: number | null) => ms === null ? 'Unknown' : ms.toLocaleString('en-US') + ' ms'
const instant = (utc: string) => utc.slice(0, -1).replace('T', ' ') + ' UTC'
const exception = (row: TraceRow) => row.hasException === null ? 'Unknown' : row.hasException ? 'Yes' : 'No'
const title = (row: TraceRow) => [name(row), operation(row), instant(row.createdOn), row.traceLogId].join(' · ')
const shortId = (id: string) => id.slice(0, 4) + '…' + id.slice(-5)

// Preserve source order within each group. Missing association IDs never share a bucket.
function group(rows: readonly TraceRow[], field: 'correlationId' | 'requestId') {
  const groups = new Map<string, TraceRow[]>()
  for (const row of rows) {
    const key = row[field] ?? 'isolated-' + row.traceLogId
    const bucket = groups.get(key)
    if (bucket) bucket.push(row)
    else groups.set(key, [row])
  }
  return Array.from(groups.entries())
}

function ExceptionMark({ row }: { row: TraceRow }) {
  const Icon = row.hasException === null ? QuestionCircle16Regular :
    row.hasException ? DismissCircle16Regular : CheckmarkCircle16Regular
  return (
    <span className="tr-exception" data-exception={exception(row)}>
      <Icon />Exception {exception(row).toLowerCase()}
    </span>
  )
}

function GroupHeader({ hits }: { hits: TraceRow[] }) {
  // Search order is descending by creation, then ascending by trace ID.
  const latest = hits[0]
  let depth: number | null = null
  let longest: number | null = null
  for (const row of hits) {
    if (row.depth !== null && (depth === null || row.depth > depth)) depth = row.depth
    if (row.executionDurationMs !== null && (longest === null || row.executionDurationMs > longest))
      longest = row.executionDurationMs
  }
  return (
    <header className="tr-group-head">
      <div className="tr-line">
        <strong>{operation(latest)}</strong>
        <span className="tr-count">{hits.length} {hits.length === 1 ? 'match' : 'matches'}</span>
      </div>
      <div className="tr-id">
        {latest.correlationId ? 'Correlation ID' : 'Isolated trace'} <code>{latest.correlationId ?? latest.traceLogId}</code>
      </div>
      <div className="tr-meta">
        <span>Latest <time dateTime={latest.createdOn}>{instant(latest.createdOn)}</time></span>
        <span>Max depth <b>{depth ?? 'Unknown'}</b></span>
        <span>Longest <b>{duration(longest)}</b></span>
      </div>
    </header>
  )
}

function Execution({ row, search = false }: { row: TraceRow, search?: boolean }) {
  return (
    <>
      <span className="tr-identity"><strong>{name(row)}</strong>
        <span>{operation(row)} {search && <code title={row.traceLogId}>{shortId(row.traceLogId)}</code>}</span>
      </span>
      <span className="tr-time"><time dateTime={row.createdOn}>{instant(row.createdOn)}</time><span>{mode[row.mode]}</span></span>
      <span className="tr-stats"><span>Depth {row.depth ?? 'Unknown'}</span>
        <b>{row.executionDurationMs === null ? 'Duration unknown' : duration(row.executionDurationMs)}</b>
        <ExceptionMark row={row} />
      </span>
    </>
  )
}

function Inspector({ row }: { row: TraceRow }) {
  return (
    <section className="tr-inspector" aria-label="Execution summary" aria-live="polite">
      <div className="tr-line"><span className="ds-kicker">Execution summary</span><ExceptionMark row={row} /></div>
      <h3>{name(row)}</h3>
      <dl>
        <div><dt>Message</dt><dd>{row.message ?? 'Unknown'}</dd></div>
        <div><dt>Primary table</dt><dd>{row.primaryTable ?? 'Unknown'}</dd></div>
        <div><dt>Operation type</dt><dd>{kind[row.operationType]}</dd></div>
        <div><dt>Mode</dt><dd>{mode[row.mode]}</dd></div>
        <div><dt>Depth</dt><dd>{row.depth ?? 'Unknown'}</dd></div>
        <div><dt>Duration</dt><dd>{duration(row.executionDurationMs)}</dd></div>
        <div className="tr-wide"><dt>Created</dt><dd>{instant(row.createdOn)}</dd></div>
        <div className="tr-wide"><dt>Execution start</dt><dd>{row.executionStart ? instant(row.executionStart) : 'Unknown'}</dd></div>
        <div className="tr-wide"><dt>Trace log ID</dt><dd><code>{row.traceLogId}</code></dd></div>
        <div className="tr-wide"><dt>Plug-in step ID</dt><dd><code>{row.pluginStepId ?? 'Unknown'}</code></dd></div>
      </dl>
    </section>
  )
}

function Investigation({ hits, hit, investigation, close, graph }: {
  graph?: Graph | null
  hits: TraceRow[], hit: TraceRow, investigation: Evidence | null, close: Props['close']
}) {
  const [inspected, inspect] = useState(hit.traceLogId)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const panel = useRef<HTMLElement>(null)
  const { matchIds, pinned, groups, byId, matches } = useMemo(() => {
    const matchIds = new Set(hits.map(row => row.traceLogId))
    const rows = investigation?.rows ?? []
    const byId = new Map(rows.map(row => [row.traceLogId, row]))
    const pinned = hits.filter(row => !byId.has(row.traceLogId))
    for (const row of pinned) byId.set(row.traceLogId, row)
    const groups = group([...pinned, ...rows], 'requestId')
    const matches = groups.flatMap(([, rows]) => rows.filter(row => matchIds.has(row.traceLogId)))
    return { matchIds, pinned: new Set(pinned.map(row => row.traceLogId)), groups, byId, matches }
  }, [hits, investigation])
  const current = byId.get(inspected)
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView({ block: 'nearest' })
    buttons.current.get(hit.traceLogId)?.scrollIntoView({ block: 'nearest' })
  }, [hit.traceLogId])

  function nextMatch() {
    const index = matches.findIndex(row => row.traceLogId === inspected)
    const next = matches[(index + 1) % matches.length]
    inspect(next.traceLogId)
    buttons.current.get(next.traceLogId)?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <section className="tr-panel tr-investigation" data-testid="investigation" aria-label="Investigation" tabIndex={-1}
      ref={panel} onKeyDown={event => { if (event.key === 'Escape') close() }}>
      <header className="tr-invest-head">
        <div className="tr-line">
          <Button appearance="subtle" icon={<ArrowLeft16Regular />} onClick={close}>Back to results</Button>
          <Button size="small" icon={<ArrowNext16Regular />} onClick={nextMatch}
            disabled={matches.length === 1 && inspected === hit.traceLogId}>Next match</Button>
        </div>
        <h2>{hit.correlationId ? 'Correlation investigation' : 'Isolated trace'}</h2>
        {hit.correlationId ? <code>{hit.correlationId}</code> : <p>No usable correlation ID was recorded.</p>}
        <div className="tr-meta">
          <span><b>{matchIds.size}</b> original {matchIds.size === 1 ? 'match' : 'matches'}</span>
          <span><b>{byId.size - matchIds.size}</b> context rows</span>
          <span><b>{groups.filter(([, rows]) => rows[0].requestId !== null).length}</b> request IDs</span>
        </div>
        {graph && <div className="tr-meta" role="status">
          <span>Observed span <b>{duration(graph.metrics.spanMs)}</b></span>
          <span>Covered <b>{duration(graph.coveredMs)}</b></span>
          <span>Uncovered <b>{duration(graph.gapMs)}</b></span>
          <span>Summed durations <b>{duration(graph.sumMs)}</b></span>
        </div>}
        {graph === null && <p role="status">Timing analysis unavailable. Trace summaries are still accessible.</p>}
        {pinned.size > 0 && <p className="tr-pin-note">
          <Pin16Regular />Pinned matches come from the search and are missing from the investigation so far.
        </p>}
      </header>
      <div className="tr-executions" role="region" aria-label="Executions by request" tabIndex={0}>
        {groups.map(([key, rows]) => (
          <section key={key}>
            <h3 className="tr-request">Request ID <code>{rows[0].requestId ?? 'Unknown'}</code></h3>
            {rows.map(row => {
              const id = row.traceLogId
              const match = matchIds.has(id)
              return (
                <button type="button" key={id} className="tr-row" data-testid="investigation-row"
                  data-match={match} aria-pressed={inspected === id}
                  ref={node => { if (node) buttons.current.set(id, node); else buttons.current.delete(id) }}
                  onClick={() => inspect(id)}>
                  <span className="tr-tags">
                    <span className="tr-badge">{match ? 'Original match' : 'Context'}</span>
                    {pinned.has(id) && <span className="tr-pin">Pinned</span>}
                    <code title={id}>{shortId(id)}</code>
                  </span>
                  <Execution row={row} />
                </button>
              )
            })}
          </section>
        ))}
      </div>
      {current && <Inspector row={current} />}
    </section>
  )
}

export function TraceResults({ search, investigation, selected, open, close, graph }: Props) {
  const groups = useMemo(() => group(search.rows, 'correlationId'), [search.rows])
  const hit = selected ? search.rows.find(row => row.traceLogId === selected) : null
  const list = useRef<HTMLDivElement>(null)
  const last = useRef<{ button: HTMLButtonElement, offset: number } | null>(null)
  const [previous, setPrevious] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (selected !== null) {
      setPrevious(selected)
      // The two-pane layout can wrap the hit to more lines. Keep it in view.
      const area = list.current
      const bounds = last.current?.button.getBoundingClientRect()
      if (area && bounds) {
        const bottom = area.getBoundingClientRect().bottom
        if (bounds.bottom > bottom) area.scrollTop += bounds.bottom - bottom
      }
      return
    }
    if (!last.current || !list.current) return
    const { button, offset } = last.current
    if (button.isConnected) {
      list.current.scrollTop = offset
      button.focus({ preventScroll: true })
      list.current.scrollIntoView({ block: 'nearest' })
    }
    last.current = null
  }, [selected])

  return (
    <div className="tr-stage">
      <div className="tr-split" data-open={!!hit}>
        <section className="tr-panel tr-search" aria-label="Trace results">
          <header className="tr-line tr-search-head">
            <Layer20Regular /><h2>Trace results</h2>
            <span className="tr-count">{groups.length} {groups.length === 1 ? 'group' : 'groups'}</span>
          </header>
          <div className="tr-list" ref={list} data-testid="search-results" role="region" aria-label="Matching traces" tabIndex={0}>
            {!groups.length && search.retrievalState === 'empty' && (
              <div className="tr-empty"><Search24Regular /><h3>No matching traces</h3>
                <p>Try a different identifier, a wider time range or fewer filters.</p>
              </div>
            )}
            {groups.map(([key, rows]) => (
              <section className="tr-group" key={key}>
                <GroupHeader hits={rows} />
                {rows.map(row => (
                  <button type="button" key={row.traceLogId} className="tr-row" aria-label={title(row)}
                    aria-description={[mode[row.mode], 'Depth ' + (row.depth ?? 'unknown'),
                      'Duration ' + duration(row.executionDurationMs), 'Exception ' + exception(row)].join(', ')}
                    aria-pressed={row.traceLogId === (selected ?? previous)} onClick={event => {
                      last.current = { button: event.currentTarget, offset: list.current?.scrollTop ?? 0 }
                      open(row.traceLogId)
                    }}>
                    <Execution row={row} search />
                    <ChevronRight16Regular />
                  </button>
                ))}
              </section>
            ))}
          </div>
        </section>
        {hit && <Investigation graph={graph} key={hit.traceLogId} hit={hit} investigation={investigation} close={close}
          hits={groups.find(([, rows]) => rows.includes(hit))![1]} />}
      </div>
    </div>
  )
}
