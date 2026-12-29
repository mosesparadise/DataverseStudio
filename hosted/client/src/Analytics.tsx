import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@fluentui/react-components'
import {
  ArrowRight16Regular, Clock16Regular, DataBarVertical16Regular, ErrorCircle16Regular,
  Info16Regular, Layer20Regular, Warning16Regular
} from '@fluentui/react-icons'
import { scopeLabel } from './SearchForm.tsx'
import type { Search } from './controller.ts'
import type { Evidence, TraceRow } from './evidence.ts'
import type { Report, Stats } from './report.ts'
import type { ActiveScope } from './types.ts'
import './analytics.css'

type Props = {
  data: Report, active: ActiveScope, environment: string, snapshot: Evidence, query: Search,
  pivot: (rows: TraceRow[]) => void
}
const logging = { off: 'Off', exceptions: 'Exceptions only', all: 'All', unknown: 'Unknown' }
const number = (n: number) => n.toLocaleString('en-US')
const duration = (n: number | null) => n === null ? 'Unavailable' : number(n) + ' ms'
const time = (iso: string) => iso.slice(0, -1).replace('T', ' ').replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1')
const trendMeasures = {
  executions: 'Executions', requests: 'Distinct requests', correlations: 'Distinct correlations',
  isolated: 'Isolated rows', knownExceptions: 'Recorded exceptions', unknownExceptions: 'Unknown exceptions',
  affectedCorrelations: 'Affected correlations', p95Ms: 'P95 duration'
}
const groupOrder = {
  sumMs: 'Cumulative work', longestMs: 'Longest duration', medianMs: 'Median', p95Ms: 'P95',
  executions: 'Matches', knownExceptions: 'Recorded exceptions'
}

function Totals({ stats }: { stats: Stats }) {
  return <dl className="an-totals">
    <div><dt>Distinct executions<DataBarVertical16Regular /></dt><dd>{number(stats.executions)}</dd>
      <dd>{number(stats.requests)} distinct request IDs</dd></div>
    <div><dt>Known correlations<Layer20Regular /></dt><dd>{number(stats.correlations)}</dd>
      <dd>{number(stats.isolated)} isolated · no correlation ID</dd></div>
    <div><dt>Recorded exceptions<ErrorCircle16Regular /></dt><dd>{number(stats.knownExceptions)}</dd>
      <dd>{number(stats.affectedCorrelations)} affected correlations · {number(stats.unknownExceptions)} unknown rows</dd></div>
    <div><dt>P95 duration<Clock16Regular /></dt><dd>{duration(stats.p95Ms)}</dd>
      <dd>{number(stats.timed)} valid durations</dd></div>
  </dl>
}

function Trends({ data, query }: Pick<Props, 'data' | 'query'>) {
  const [measure, setMeasure] = useState<keyof typeof trendMeasures>('executions')
  const [selected, setSelected] = useState(() => Math.max(0, data.buckets.findIndex(bucket => bucket.executions > 0)))
  const { buckets, from, to } = data
  if (!from || !to || !buckets.length)
    return <p>No matching executions to establish a trend interval.</p>
  const active = buckets[selected]
  const highest = Math.max(1, ...buckets.map(bucket => bucket[measure] ?? 0))
  function value(stats: Stats) {
    return measure === 'p95Ms' ? duration(stats.p95Ms) : number(stats[measure])
  }
  return <div className="an-panel">
    <div className="an-line">
      <h3>Activity over time</h3>
      <label>Trend measure
        <select value={measure} onChange={event => setMeasure(event.target.value as keyof typeof trendMeasures)}>
          {Object.entries(trendMeasures).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>
    <p>16 equal UTC intervals from {time(from)} to {time(to)} (end excluded).
      {query.kind !== 'createdOn' && ' The window spans the earliest start through one millisecond after the latest.'}
      {' '}Rows use execution start or, when missing, creation time ({number(data.fallback)} rows).
      {data.outside > 0 && <> Starts outside this window ({number(data.outside)}) still count toward search and group totals.</>}</p>
    <div className="an-scroll">
      <div role="group" aria-label="UTC trend" className="an-bars">
        {buckets.map((bucket, index) => {
          const amount = bucket[measure]
          const description = 'Interval ' + (index + 1) + ', ' + time(bucket.from) + ' to ' + time(bucket.to) +
            ' UTC, ' + trendMeasures[measure] + ' ' + value(bucket)
          return <button key={index} type="button" aria-label={description} title={description}
            aria-pressed={selected === index} tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)} onKeyDown={event => {
              const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buckets.length - 1 }[event.key]
              if (next === undefined) return
              event.preventDefault()
              const button = event.currentTarget.parentElement?.querySelectorAll('button')[next]
              if (button) { setSelected(next); button.focus() }
            }}>
            <span><i style={{ height: ((amount ?? 0) / highest * 100) + '%' }} data-missing={amount === null} /></span>
            <b>{amount === null ? '—' : number(amount)}</b>
          </button>
        })}
      </div>
    </div>
    <div className="an-selection" role="status">
      <strong>Interval {selected + 1}</strong>
      <span>{time(active.from)} to {time(active.to)} UTC</span>
      <strong>{trendMeasures[measure]} · {value(active)}</strong>
    </div>
    <p>Use the arrow keys to inspect intervals. A request or correlation can appear in several intervals.
      Period totals count each ID once.</p>
    <details>
      <summary>Trend table</summary>
      <div className="an-scroll" tabIndex={0} role="region" aria-label="Interval details">
        <table aria-label="Trend intervals">
          <thead><tr><th scope="col">UTC interval</th>
            {Object.values(trendMeasures).map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{buckets.map((bucket, index) => <tr key={index}>
            <th scope="row">{time(bucket.from)}<br />to {time(bucket.to)}</th>
            <td>{bucket.executions}</td><td>{bucket.requests}</td><td>{bucket.correlations}</td><td>{bucket.isolated}</td>
            <td>{bucket.knownExceptions}</td><td>{bucket.unknownExceptions}</td><td>{bucket.affectedCorrelations}</td>
            <td>{duration(bucket.p95Ms)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </div>
}

function Performance({ data, pivot }: Pick<Props, 'data' | 'pivot'>) {
  const [order, setOrder] = useState<keyof typeof groupOrder>('sumMs')
  const [limit, setLimit] = useState(25)
  const groups = useMemo(() => order === 'sumMs' ? data.groups :
    data.groups.toSorted((a, b) => (b[order] ?? -1) - (a[order] ?? -1)), [data, order])
  return <div className="an-panel">
    <div className="an-line">
      <h3>Plug-in performance <span className="ds-kind">{number(groups.length)} {groups.length === 1 ? 'group' : 'groups'}</span></h3>
      <label>Highest first
        <select value={order} onChange={event => setOrder(event.target.value as keyof typeof groupOrder)}>
          {Object.entries(groupOrder).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>
    <p>Median and P95 use nearest rank on complete reads. P95 needs at least 20 valid durations.
      Cumulative work adds valid durations, including overlapping executions.</p>
    <table className="an-groups" aria-label="Plug-in performance">
      <thead><tr>{['Plug-in and step', 'Matches', 'Timed', 'Median', 'P95', 'Longest', 'Cumulative work',
        'Exception rows'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{groups.slice(0, limit).map(group => {
        const type = group.typeName ?? 'Unknown type'
        const operation = [group.message ?? 'Unknown message', group.primaryTable ?? 'Unknown table',
          group.mode === 'unknown' ? 'Unknown mode' : group.mode].join(' · ')
        const step = group.pluginStepId ?? 'Unknown'
        return <tr key={group.key}>
          <th scope="row">
            <strong><bdi>{type}</bdi></strong>
            <span><bdi>{operation}</bdi></span>
            <code>Step {step}</code>
            <Button size="small" type="button" icon={<ArrowRight16Regular />} iconPosition="after"
              aria-label={'Open matches ' + type + ' · ' + operation + ' · Step ' + step}
              onClick={() => pivot(group.rows)}>Open matches</Button>
          </th>
          <td data-label="Matches">{number(group.executions)}</td>
          <td data-label="Timed">{number(group.timed)}</td>
          <td data-label="Median">{duration(group.medianMs)}</td>
          <td data-label="P95">{duration(group.p95Ms)}</td>
          <td data-label="Longest">{duration(group.longestMs)}</td>
          <td data-label="Cumulative work">{duration(group.sumMs)}</td>
          <td data-label="Exception rows">{number(group.knownExceptions)}
            <small>{number(group.unknownExceptions)} unknown</small></td>
        </tr>
      })}</tbody>
    </table>
    {!groups.length && <p>No matching executions.</p>}
    {groups.length > limit && <Button type="button" onClick={() => setLimit(limit + 25)}>
      Show more groups ({number(groups.length - limit)} remaining)</Button>}
  </div>
}

export function Analytics({ data, active, environment, snapshot, query, pivot }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [])
  return <section className="an-report" aria-label="Search analytics">
    <div className="an-panel">
      <div className="an-line">
        <h2 tabIndex={-1} ref={heading}>Execution analytics</h2>
        <strong>{environment}</strong>
        <span className="ds-kind" data-partial={data.partial}>{data.partial ? 'Partial read' : 'Complete read'}</span>
        <span>Last refreshed <time dateTime={snapshot.observedAt}>{time(snapshot.observedAt)} UTC</time></span>
      </div>
      <p><strong>Search scope · {number(snapshot.retrievedCount)} matching {snapshot.retrievedCount === 1 ? 'row' : 'rows'}</strong> · {scopeLabel(query)}</p>
      <p>Only the original search matches contribute to these measures. Related executions added during drill-down stay separate.</p>
      <p>Plug-in tracing · {logging[active.loggingSetting]}
        {active.settingObservedAt && ' as of ' + time(active.settingObservedAt) + ' UTC'} · Historical capture coverage unknown
        {' · '}Exception evidence {snapshot.exceptionState}</p>
      {data.partial && <div className="an-warning"><Warning16Regular />
        Partial read. Counts describe the rows retrieved so far. Median and P95 are unavailable.</div>}
    </div>
    <Totals stats={data.totals} />
    {data.totals.exceptions === null && <p className="an-notice">
      <Info16Regular />Total exception count unknown. Recorded exceptions are a lower bound for this search.
    </p>}
    <p className="an-notice"><Info16Regular />Several exception rows may describe one issue.
      These counts cannot establish a transaction failure rate.</p>
    <Trends data={data} query={query} />
    <Performance data={data} pivot={pivot} />
  </section>
}
