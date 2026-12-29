import { useEffect, useState } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { ArrowLeft20Regular, CheckmarkCircle20Regular, Pulse20Regular, Warning20Regular } from '@fluentui/react-icons'
import type { StudioController } from './controller.ts'
import type { ActiveScope } from './types.ts'
import { SearchForm, scopeLabel } from './SearchForm.tsx'
import { TraceResults } from './TraceResults.tsx'
import { useRead } from './useRead.ts'
import { useAnalysis } from './useAnalysis.ts'
import './explorer.css'

type Read = ReturnType<typeof useRead>
const faults: Record<number, string> = {
  400: 'Check your search criteria',
  404: 'Selected trace unavailable. The original search match stays pinned.',
  409: 'Read expired or replaced. Restart the search.',
  410: 'Cursor expired. Restart to read fresh data. The source may have changed.',
  422: 'Inconsistent trace page. Restart to read fresh data.',
  429: 'Dataverse is throttling reads.',
  503: 'Trace reads are unavailable. Try again later.',
  504: 'The read timed out.'
}
function useWait(until?: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!until || until <= Date.now()) return
    setNow(Date.now())
    const timer = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= until) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [until])
  return Math.max(0, Math.ceil(((until ?? 0) - Math.max(now, Date.now())) / 1000))
}

// Keep keyboard focus local when the last transient progress action goes away.
function progressAction(node: HTMLSpanElement | null) {
  if (node) return () => {
    if (node.contains(document.activeElement)) node.closest('section')?.focus()
  }
}

function Progress({ title, read, search, wait }: { title: string, read: Read, search: Read, wait: number }) {
  const { job, resume, restart, cancel } = read
  if (!job) return <section className="ds-sr"><div role="status" aria-atomic="true" /></section>
  const { evidence, running, cancelled, status } = job
  const warnings = evidence?.warnings ?? []
  const partial = cancelled || status !== undefined || evidence?.retrievalState === 'partial' ||
    ['partial', 'unavailable'].includes(evidence?.exceptionState ?? '')
  const pending = evidence?.exceptionState === 'pending'
  const canResume = !!evidence?.nextCursor && ![409, 410, 422].includes(status ?? 0)
  const label = running ? pending && evidence.retrievalState === 'complete' ? 'Checking exceptions' : 'Reading' :
    partial ? 'Partial' : evidence?.retrievalState === 'empty' ? 'Empty' : 'Complete'
  return <section tabIndex={-1} className={'te-progress' + (partial ? ' te-partial' : '')} aria-label={title + ' progress'}>
    <div role="status" aria-atomic="true">
      {running ? <Spinner size="tiny" /> : partial ? <Warning20Regular /> : <CheckmarkCircle20Regular />}
      <strong>{title} · {label}</strong>
      {evidence && <>
        <span>&nbsp;{evidence.retrievedCount.toLocaleString()} distinct {evidence.retrievedCount === 1 ? 'row' : 'rows'}</span>
        <span>&nbsp;Exceptions {evidence.exceptionState}</span>
        <span>&nbsp;Updated {evidence.observedAt.slice(11, 19)} UTC</span>
      </>}
      {cancelled && <span>&nbsp;Cancelled</span>}
      {warnings.includes('limit_reached') && <span>&nbsp;Read limit reached</span>}
      {warnings.includes('source_changed') && <span>&nbsp;Source changed during the read</span>}
      {warnings.includes('classification_incomplete') && <span>&nbsp;Unconfirmed exceptions remain unknown</span>}
      {status !== undefined && <span>&nbsp;{faults[status] ?? 'Could not finish the read.'}</span>}
    </div>
    {wait > 0 && job.retryAt && <span role="timer">Try again in {wait} s</span>}
    {(running || partial) && <span ref={progressAction}>
      {running || (status === 429 && wait > 0) ?
        <Button size="small" onClick={cancel}>Cancel</Button> :
        <Button size="small" disabled={wait > 0}
          onClick={status === 409 ? search.restart : canResume ? resume : restart}>
          {canResume ? 'Resume' : 'Restart'}</Button>}
    </span>}
  </section>
}

export function Explorer({ controller, active, canInspect, environments }: {
  controller: StudioController, active: ActiveScope, canInspect: boolean, environments: () => void
}) {
  const search = useRead(controller, 'search')
  const investigation = useRead(controller, 'correlation')
  const expansion = investigation.job
  const graph = useAnalysis(controller.workspace, active.organizationId, expansion?.evidence ?? null,
    expansion?.hit?.traceLogId ?? null, expansion?.evidence?.retrievalState === 'complete' &&
      !expansion.cancelled && expansion.status === undefined && !expansion.running &&
      expansion.evidence.exceptionState === 'complete', !!expansion?.running)
  const results = search.job?.evidence
  const query = search.job?.request
  const wait = useWait(controller.retryAt)

  function resetInvestigation() {
    controller.workspace.clearDetail()
    investigation.reset()
  }

  function open(hitId: string) {
    const hit = results?.rows.find(row => row.traceLogId === hitId)
    if (!results || !hit || wait > 0) return false
    controller.workspace.clearDetail()
    investigation.start({ operation: 'investigations', body: { searchRef: results.readRef, hitId } }, hit)
    return true
  }

  const original = { ...search, restart() { resetInvestigation(); search.restart() } }
  const logging = { off: 'Off', exceptions: 'Exceptions only', all: 'All', unknown: 'Unknown' }[active.loggingSetting]
  return <div className="ds-content te-explorer">
    <div className="ds-heading">
      <div><div className="ds-kicker">Diagnostics</div><h1>Trace Explorer</h1></div>
      <Button onClick={environments} icon={<ArrowLeft20Regular />}>Environments</Button>
    </div>
    <p>Plug-in tracing · {logging}
      {active.settingObservedAt && ' as of ' + active.settingObservedAt.slice(0, 19).replace('T', ' ') + ' UTC'} <span aria-hidden="true"> / </span> Historical coverage unknown</p>
    {controller.readsDisabled && <div className="ds-notice" role="status">
      <Warning20Regular />Trace reads are disabled on this deployment. You can still manage your connection.
    </div>}
    <SearchForm controller={controller} disabled={controller.readsDisabled || wait > 0} submit={body => {
      resetInvestigation()
      search.start({ operation: 'searches', body })
    }} />
    {query?.operation === 'searches' && <p className="te-scope">{scopeLabel(query.body)}</p>}
    {wait > 0 && !search.job?.retryAt && !investigation.job?.retryAt &&
      <p role="status">Dataverse is throttling reads. <span role="timer">Try again in {wait} s</span></p>}
    <div className="te-status">
      <Progress title="Search" read={original} search={original} wait={wait} />
      <Progress title="Investigation" read={investigation} search={original} wait={wait} />
    </div>
    {results ? <TraceResults controller={controller} canInspect={canInspect} graph={graph} key={results.readRef} search={results} investigation={investigation.job?.evidence ?? null}
      selected={investigation.job?.hit?.traceLogId ?? null} open={open} close={resetInvestigation} /> :
      !search.job && !controller.readsDisabled && <div className="ds-empty te-start">
        <span className="ds-glyph"><Pulse20Regular /></span>
        <h2>Find a plug-in execution</h2>
        <p>Search by creation time or a specific ID. Open a match to see related executions across requests and depths.</p>
      </div>}
  </div>
}
