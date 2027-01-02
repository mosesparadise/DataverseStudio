import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Investigation } from './Investigation.tsx'
import { Divider } from './Divider.tsx'
import {
  CheckmarkCircle16Regular, ChevronRight16Regular,
  DismissCircle16Regular, Layer20Regular, QuestionCircle16Regular, Search24Regular,
} from '@fluentui/react-icons'
import type { Evidence, TraceRow } from './evidence.ts'
import type { Graph } from './graph.ts'
import type { StudioController } from './controller.ts'
import { DetailInspector } from './DetailInspector.tsx'
import { BookmarkAction, type Bookmark } from './Bookmarks.tsx'
import { CopyLink } from './TraceLinks.tsx'
import type { ActiveScope } from './types.ts'
import type { ResultPosition } from './SearchReport.tsx'
import './results.css'

type Props = {
  entries: Bookmark[]
  update: (next: Bookmark[]) => void
  active: ActiveScope
  controller: StudioController
  canInspect: boolean
  graph?: Graph | null
  position?: ResultPosition
  matches?: TraceRow[]
  search: Evidence
  investigation: Evidence | null
  selected: string | null
  open: (hitId: string) => boolean
  close: () => void
}

const mode = { synchronous: 'Synchronous', asynchronous: 'Asynchronous', unknown: 'Unknown mode' }
const kind = { plugin: 'Plug-in', workflowActivity: 'Workflow activity', unknown: 'Unknown operation type' }
const name = (row: TraceRow) => row.typeName ?? 'Unknown class'
const operation = (row: TraceRow) => [row.message, row.primaryTable].filter(Boolean).join(' · ') || 'Unknown operation'
const duration = (ms: number | null) => ms === null ? 'Unknown' : ms.toLocaleString('en-US') + ' ms'
const instant = (utc: string) => utc.slice(0, -1).replace('T', ' ') + ' UTC'
const exception = (row: TraceRow) => row.hasException === null ? 'Unknown' : row.hasException ? 'Yes' : 'No'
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

const GroupHeader = memo(function GroupHeader({ hits }: { hits: TraceRow[] }) {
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
})

const Execution = memo(function Execution({ row, search = false }: { row: TraceRow, search?: boolean }) {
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
})

function Inspector({ row }: { row: TraceRow }) {
  return (
    <section className="tr-inspector" aria-label="Execution summary" aria-live="polite">
      <div className="tr-line"><span className="ds-kicker">Execution summary</span><ExceptionMark row={row} /></div>
      <h3>{name(row)}</h3>
      <dl>
        <div className="tr-wide"><dt>Request ID</dt><dd><code>{row.requestId ?? 'Unknown'}</code></dd></div>
        <div className="tr-wide"><dt>Correlation ID</dt><dd><code>{row.correlationId ?? 'Isolated'}</code></dd></div>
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

export function TraceResults({ position, entries, update, active, controller, canInspect, search, matches = search.rows, investigation, selected, open, close, graph }: Props) {
  const groups = useMemo(() => group(matches, 'correlationId'), [matches])
  const hit = selected ? matches.find(row => row.traceLogId === selected) : null
  const [focus, setFocus] = useState(false)
  const [pane, setPane] = useState('investigation')
  const [width, setWidth] = useState(318)
  const [available, setAvailable] = useState(1024)
  const stage = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)))
    observer.observe(stage.current!)
    return () => observer.disconnect()
  }, [])
  const max = Math.max(280, Math.min(650, available - 530))
  const size = Math.min(width, max)
  const list = useRef<HTMLDivElement>(null)
  const last = useRef<{ button: HTMLButtonElement, offset: number } | null>(null)
  const [previous, setPrevious] = useState<string | null>(null)
  useLayoutEffect(() => {
    const area = list.current
    if (!position || !area) return
    setPrevious(position.current.id)
    area.scrollTop = position.current.offset
    return () => { position.current.offset = last.current?.offset ?? area.scrollTop }
  }, [position])
  useLayoutEffect(() => {
    if (selected !== null) {
      if (position) position.current.id = selected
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
    setFocus(false)
    setPane('investigation')
    if (!last.current || !list.current) return
    const { button, offset } = last.current
    if (button.isConnected) {
      list.current.scrollTop = offset
      button.focus({ preventScroll: true })
      list.current.scrollIntoView({ block: 'nearest' })
    }
    last.current = null
  }, [selected, position])

  function inspector(row: TraceRow) {
    const target = { profileKey: active.profileKey, organizationId: active.organizationId,
      traceLogId: row.traceLogId, correlationId: row.correlationId }
    const member = investigation?.rows.some(candidate => candidate.traceLogId === row.traceLogId)
    return <>
      <Inspector row={row} />
      {!canInspect ? <p className="iv-empty">Your account can view summaries only.</p> :
        !member || !investigation ? <p className="iv-empty">Details require a retrieved investigation row.</p> :
          <DetailInspector key={[investigation.generation, investigation.readRef, row.traceLogId].join(':')}
            controller={controller} plugin={name(row)} investigationRef={investigation.readRef} traceLogId={row.traceLogId} />}
      {member && controller.hasFeature('bookmarks') && <BookmarkAction key={row.traceLogId} entries={entries}
        update={update} target={target} label={row.typeName ?? 'Unknown plug-in'} />}
      {member && controller.hasFeature('links') && <CopyLink target={target} />}
    </>
  }

  return (
    <div className="tr-stage" ref={stage} data-pane={pane} data-focus={!!hit && focus}>
      {hit && !focus && <div className="iv-mobile iv-modes" role="group" aria-label="Workspace panes">
        <button aria-pressed={pane === 'groups'} onClick={() => setPane('groups')}>Groups</button>
        <button aria-pressed={pane === 'investigation'} onClick={() => setPane('investigation')}>Investigation</button>
      </div>}
      <div className="tr-split" data-open={!!hit}
        style={{ '--iv-list': size + 'px' } as React.CSSProperties}>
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
                  <button type="button" key={row.traceLogId} className="tr-row"
                    aria-pressed={row.traceLogId === (selected ?? previous)} onClick={event => {
                      if (selected !== row.traceLogId && !open(row.traceLogId)) return
                      last.current = { button: event.currentTarget, offset: list.current?.scrollTop ?? 0 }
                      setPane('investigation')
                    }}>
                    <Execution row={row} search />
                    <span className="ds-sr">Trace log ID {row.traceLogId}</span>
                    <ChevronRight16Regular />
                  </button>
                ))}
              </section>
            ))}
          </div>
        </section>
        {hit && <Divider label="Results width" min={280} max={max} value={size} onChange={setWidth} />}
        {hit && <Investigation focus={focus} setFocus={setFocus} inspector={inspector} graph={graph}
          key={hit.traceLogId} hit={hit} investigation={investigation} close={close}
          hits={groups.find(([, rows]) => rows.includes(hit))![1]} />}
      </div>
    </div>
  )
}
