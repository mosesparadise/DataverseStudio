import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Divider } from './Divider.tsx'
import type { ViewProps } from './view.ts'
import './waterfall.css'

const mode = { synchronous: 'Synchronous', asynchronous: 'Asynchronous', unknown: 'Unknown mode' }
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const milliseconds = (time: number) => number.format(time) + ' ms'
const prettyUtc = (value: string) => value.slice(0, -1).replace('T', ' ') + ' UTC'

export function Waterfall({ rows, graph, matchIds, pinned, selected, select, zoom }: ViewProps & { zoom: number }) {
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(260)
  const [viewport, setViewport] = useState(600)
  useLayoutEffect(() => {
    const host = container.current!
    const measure = () => setViewport(host.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    measure()
    return () => observer.disconnect()
  }, [])

  // Fit the entire observed interval, even when some rows are locally hidden.
  // Zoom changes only the scale, never the underlying evidence or label width.
  const stacked = viewport < 450
  const maximum = Math.max(190, Math.min(500, viewport - 242))
  const labels = Math.min(maximum, width)
  const fixed = (stacked ? 0 : labels) + 96
  const track = Math.max(1, viewport - fixed) * zoom
  const start = graph?.metrics.startMs ?? null
  const span = graph?.metrics.spanMs ?? null
  const divisions = Math.max(1, Math.min(64, Math.floor(track / (span && span > 99999 ? 125 : 78))))
  const ticks = span === null ? [] : span === 0 ? [0] : Array.from({ length: divisions + 1 }, (_, i) => i / divisions)
  const style = {
    '--wf-labels': (stacked ? viewport : labels) + 'px',
    '--wf-grid': (100 / divisions) + '%',
    width: zoom === 1 ? '100%' : (track + fixed) + 'px'
  } as CSSProperties
  const origin = start === null ? null : new Date(start).toISOString()

  return (
    <div className="wf" ref={container} data-stacked={stacked} data-large={rows.length > 100} data-zoom={zoom}>
      <div className="wf-canvas" style={style}>
        <div className="wf-head">
          <div className="wf-heading">
            <span><strong>Execution</strong>{origin && <time dateTime={origin} title={prettyUtc(origin)}>
              {origin.slice(11, -1)} UTC
            </time>}</span>
            {!stacked && <Divider label="Operation labels" min={170} max={maximum} value={labels} onChange={setWidth} />}
          </div>
          <div className="wf-axis">
            {span === null ? <span>{graph === undefined ? 'Awaiting timing' : 'Timing unavailable'}</span> :
              ticks.map(fraction => <span key={fraction} style={{ left: (fraction * 100) + '%' }}>
                {milliseconds(span * fraction)}
              </span>)}
          </div>
          <span className="wf-duration">Duration</span>
        </div>
        {rows.map(row => <WaterfallRow key={row.traceLogId} row={row} start={start} span={span}
          match={matchIds.has(row.traceLogId)} pending={pinned.has(row.traceLogId)} waiting={graph === undefined}
          selected={selected === row.traceLogId} select={select} />)}
      </div>
    </div>
  )
}

// Selection and zoom must not reformat every label in a large correlation.
const WaterfallRow = memo(function WaterfallRow({ row, match, pending, waiting, selected, select, start, span }: {
  row: ViewProps['rows'][number]
  match: boolean
  pending: boolean
  waiting: boolean
  selected: boolean
  select: ViewProps['select']
  start: number | null
  span: number | null
}) {
  const id = row.traceLogId
  const name = row.typeName ?? 'Unknown class'
  const context = [row.message, row.primaryTable].filter(Boolean).join(' · ') || 'Unknown operation'
  const exception = row.hasException === null ? 'unknown' : row.hasException ? 'yes' : 'no'
  const depth = 'Depth ' + (row.depth ?? 'unknown')
  const duration = row.executionDurationMs
  const durationLabel = duration === null ? 'Unknown' : milliseconds(duration)
  const offset = start !== null && row.executionStart && !pending ? Date.parse(row.executionStart) - start : null
  const timed = offset !== null && duration !== null && span !== null && offset >= 0 && offset + duration <= span
  const unavailable = pending ? 'Pinned' : !row.executionStart ? 'Start unknown' : duration === null ?
    'Duration unknown' : waiting ? 'Awaiting timing' : 'Timing unavailable'
  const description = [name, context, match ? 'Original match' : 'Context', pending ? 'Pinned' : null,
    mode[row.mode], depth, 'Exception ' + exception, row.executionStart ? prettyUtc(row.executionStart) : 'Start unknown',
    timed ? 'Start +' + milliseconds(offset) : null, 'Duration ' + durationLabel, id].filter(Boolean).join(' · ')

  return (
    <button type="button" className="wf-row" data-testid="investigation-row" data-trace-id={id}
      aria-description={[row.executionStart ? prettyUtc(row.executionStart) : 'Start unknown', id].join(' · ')}
      title={description} aria-pressed={selected} onClick={() => select(id)}
      data-match={match} data-exception={exception} data-mode={row.mode}>
      <span className="wf-label">
        <strong>{name}</strong>
        <span>{context} · {depth}</span>
        <span className="wf-meta">
          <span className="wf-match">{match ? 'Original match' : 'Context'}</span>
          <span>{mode[row.mode]}</span>
          <span className="wf-exception">Exception {exception}</span>
        </span>
      </span>
      <span className="wf-track">
        {timed ? <>
          <span className="wf-bar" data-point={duration === 0} style={{
            left: (span ? offset / span * 100 : 0) + '%',
            width: (span ? duration / span * 100 : 0) + '%'
          }} />
          <span className="wf-offset" style={{ left: (span ? offset / span * 100 : 0) + '%' }}
            data-end={span > 0 && offset > span / 2}><span className="ds-sr">Start </span>+{milliseconds(offset)}</span>
        </> : <span className="wf-empty">{unavailable}</span>}
      </span>
      <strong className="wf-duration"><span className="ds-sr">Duration </span>{durationLabel}</strong>
    </button>
  )
})
