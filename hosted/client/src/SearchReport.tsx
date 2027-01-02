import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button } from '@fluentui/react-components'
import { ArrowLeft16Regular, DataBarVertical20Regular } from '@fluentui/react-icons'
import { Analytics } from './Analytics.tsx'
import { report } from './report.ts'
import type { Search } from './controller.ts'
import type { ActiveScope } from './types.ts'
import type { Evidence, TraceRow } from './evidence.ts'
import './search-report.css'

// Scoped by the search readRef key. A report pivot never receives this ref.
export type ResultPosition = RefObject<{ offset: number, id: string | null }>

type Props = {
  active: ActiveScope
  environment: string
  snapshot: Evidence
  query: Search
  enabled: boolean
  partial: boolean
  reset: () => void
  open: (id: string) => boolean
  children: (matches?: TraceRow[], position?: ResultPosition) => ReactNode
}

type View = 'results' | 'analytics' | TraceRow[]

// Only the immutable search response enters report(). An investigation owns
// a different read handle, and a drill-down is a local projection of matches.
export function SearchReport({ active, environment, snapshot, query, enabled, partial, reset, open, children }: Props) {
  const data = useMemo(() => enabled ? report(snapshot, query, partial) : null,
    [enabled, snapshot, query, partial])
  const [view, setView] = useState<View>('results')
  const [previous, setPrevious] = useState(snapshot)
  const position = useRef({ offset: 0, id: null as string | null })
  const origin = useRef<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  if (previous !== snapshot || (!data && view !== 'results')) {
    setPrevious(snapshot)
    setView('results')
  }
  if (!data) return children(undefined, position)
  const { totals } = data
  const pivoted = Array.isArray(view)
  const label = pivoted ? 'Back to Analytics' : view === 'analytics' ? 'Back to results' : 'Analytics'

  function navigate() {
    reset()
    setView(view === 'analytics' ? 'results' : 'analytics')
    if (pivoted) requestAnimationFrame(() => {
      if (origin.current?.isConnected) origin.current.focus()
      else button.current?.focus()
    })
  }
  function pivot(rows: TraceRow[]) {
    if (rows.length === 0) return
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setView(rows)
    // Never choose between multiple correlations on the operator's behalf.
    const first = rows[0]
    const single = rows.length === 1 || (first.correlationId !== null &&
      rows.every(row => row.correlationId === first.correlationId))
    if (!single || !open(first.traceLogId)) requestAnimationFrame(() => button.current?.focus())
  }

  return <>
    <div className="sr-bar" role="group" aria-label="Search population">
      <div>
        <strong>{data.partial ? 'Partial search' : 'Search matches'}</strong>
        <span>{totals.executions.toLocaleString()} {totals.executions === 1 ? 'execution' : 'executions'}</span>
        <span>{totals.correlations.toLocaleString()} known {totals.correlations === 1 ? 'correlation' : 'correlations'}</span>
        <span>{totals.knownExceptions.toLocaleString()} with exception evidence</span>
        {totals.unknownExceptions > 0 && <span>{totals.unknownExceptions.toLocaleString()} unknown</span>}
      </div>
      <Button ref={button} icon={view === 'results' ? <DataBarVertical20Regular /> : <ArrowLeft16Regular />}
        onClick={navigate}>{label}</Button>
    </div>
    {view !== 'results' && <div hidden={pivoted}>
      <Analytics data={data} active={active} environment={environment} snapshot={snapshot} query={query} pivot={pivot} />
    </div>}
    {pivoted && <p className="sr-pivot" role="status">Report drill-down · {view.length} of {totals.executions} matches.
      Related executions appear as context and do not change the report.</p>}
    {view !== 'analytics' && (pivoted ? children(view) : children(undefined, position))}
  </>
}
