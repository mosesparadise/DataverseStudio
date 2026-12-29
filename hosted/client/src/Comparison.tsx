import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@fluentui/react-components'
import { Dismiss16Regular, Warning16Regular } from '@fluentui/react-icons'
import { compareInvestigations, type InvestigationComparison } from './comparison.ts'
import type { Evidence } from './evidence.ts'
import './comparison.css'

type Group = InvestigationComparison['left']
type TypeSample = InvestigationComparison['types'][number]
const instant = (utc: string) => utc.slice(0, -1).replace('T', ' ')
const work = (ms: number | null) => ms === null ? 'Unavailable' : ms.toLocaleString('en-US') + ' ms'
const executions = (count: number) => count + (count === 1 ? ' execution' : ' executions')
const kind = { plugin: 'Plug-in', workflowActivity: 'Workflow activity', unknown: 'Unknown operation type' }

function Sample({ side, group }: { side: 'A' | 'B', group: Group }) {
  return <div className="cmp-group">
    <div className="cmp-line">
      <h3>Group {side}</h3>
      <span className="ds-kind" data-partial={group.partial}>{group.partial ? 'Partial' : 'Complete read'}</span>
    </div>
    <div>{group.isolated ? 'Isolated trace' : 'Correlation ID'} <code className="ds-mono">{group.id}</code></div>
    <div className="cmp-size"><strong>{executions(group.count)}</strong> · {group.timed} with duration</div>
    <p>Created (UTC) <time dateTime={group.from}>{instant(group.from)}</time>
      {group.to !== group.from && <> to <time dateTime={group.to}>{instant(group.to)}</time></>}</p>
    <p>Retrieval {group.retrieval} · Exception evidence {group.exceptions} · Capture coverage unknown</p>
  </div>
}

function TypeRow({ sample }: { sample: TypeSample }) {
  const [shown, show] = useState(8)
  return <div className="cmp-type">
    <div className="cmp-grid">
      <h3><bdi>{sample.name ?? 'Unknown type'}</bdi></h3>
      {([sample.left, sample.right]).map((item, i) =>
        <div key={i}>
          <span className="cmp-label">Group {i === 0 ? 'A' : 'B'}</span>
          <strong>{work(item.duration)}</strong>
          <small>{item.count ? executions(item.count) : 'Unobserved'}</small>
        </div>)}
      <div>
        <span className="cmp-label">A − B</span>
        <strong>{sample.difference !== null && sample.difference > 0 && '+'}{work(sample.difference)}</strong>
      </div>
    </div>
    <ul aria-label="Executions by operation">
      {sample.operations.slice(0, shown).map((op, index) => <li key={index}>
        <span><bdi>{op.message ?? 'Unknown message'}</bdi> · <bdi>{op.primaryTable ?? 'Unknown table'}</bdi>
          {' · '}{kind[op.operationType]} · {op.mode === 'unknown' ? 'Unknown mode' : op.mode} · Depth {op.depth ?? 'unknown'}</span>
        <span className="cmp-counts">A {op.left} · B {op.right}</span>
      </li>)}
    </ul>
    {shown < sample.operations.length && <Button size="small" type="button" onClick={() => show(shown + 25)}>
      Show more operations ({sample.operations.length - shown} remaining)</Button>}
  </div>
}

export function Comparison({ left, right, close }: { left: Evidence, right: Evidence, close: () => void }) {
  const result = useMemo(() => compareInvestigations(left, right), [left, right])
  const [shown, show] = useState(25)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [])
  return <section className="cmp" aria-labelledby={id}>
    <div className="cmp-line">
      <h2 id={id} ref={heading} tabIndex={-1}>Investigation comparison</h2>
      <Button type="button" icon={<Dismiss16Regular />} onClick={close}>Close comparison</Button>
    </div>
    {!result ? <p role="alert">Unavailable. Choose two different investigations in the same verified environment.</p> :
      <>
        <div className="cmp-samples">
          <Sample side="A" group={result.left} />
          <Sample side="B" group={result.right} />
        </div>
        {(result.left.partial || result.right.partial) && <div className="cmp-warning">
          <Warning16Regular />Partial evidence limits the scope of this comparison. All differences are unavailable.
        </div>}
        <p>Both samples use fresh expanded reads in this environment. Cumulative work sums durations that may overlap.
          Elapsed time can differ. Two samples alone cannot establish a regression.</p>
        <p>A difference requires the same full type on both sides and a duration for every execution of that type.</p>
        <div className="cmp-grid cmp-columns" aria-hidden="true">
          <span>Full plug-in type · Operations</span><span>A work</span><span>B work</span><span>Difference · A − B</span>
        </div>
        {result.types.slice(0, shown).map(sample => <TypeRow key={JSON.stringify(sample.name)} sample={sample} />)}
        {shown < result.types.length && <Button type="button" onClick={() => show(shown + 25)}>
          Show more types ({result.types.length - shown} remaining)</Button>}
      </>}
  </section>
}
