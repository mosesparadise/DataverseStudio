import { useMemo, useState, type CSSProperties } from 'react'
import { ArrowDown16Regular, ArrowSort16Regular, ArrowUp16Regular, BranchFork16Regular } from '@fluentui/react-icons'
import type { TraceRow } from './evidence.ts'
import type { Operation } from './graph.ts'
import type { ViewProps } from './view.ts'
import './operations.css'

const mode = { synchronous: 'Synchronous', asynchronous: 'Asynchronous', unknown: 'Unknown mode' }
const reason: Record<Operation['reasonKind'], string> = {
  top: 'Top level', inferred: 'Inferred', explicit: 'Explicit', conflict: 'Conflict', cycle: 'Cycle rejected',
  partial: 'Partial', uncorrelated: 'Isolated trace', async: 'Asynchronous', missing: 'Missing context',
  uncertain: 'Uncertain', ambiguous: 'Ambiguous'
}
const shortId = (id: string) => id.slice(0, 8) + '…' + id.slice(-4)
const start = (row: TraceRow) => row.executionStart?.slice(0, -1).replace('T', ' ') ?? 'Unknown'
const duration = (row: TraceRow) => row.executionDurationMs === null ? 'Unknown' : row.executionDurationMs + ' ms'
const exception = (row: TraceRow) => row.hasException === null ? 'unknown' : row.hasException ? 'yes' : 'no'

function ExecutionButton({ row, view, compact }: { row: TraceRow, view: ViewProps, compact?: boolean }) {
  const id = row.traceLogId
  const match = view.matchIds.has(id)
  return (
    <button type="button" className="ov-trace" aria-pressed={view.selected === id} onClick={() => view.select(id)}
      data-testid="investigation-row" data-trace-id={id} data-match={match}>
      <span className="ov-identity">
        <strong>{row.typeName ?? 'Unknown class'}</strong>
        <span>{row.message ?? 'Unknown message'} · {row.primaryTable ?? 'Unknown table'}</span>
        <span className="ov-tags">
          <span className="ov-badge">{match ? 'Original match' : 'Context'}</span>
          {view.pinned.has(id) && <b>Pinned</b>}
          <code title={id}>{shortId(id)}</code>
        </span>
      </span>
      <span className={compact ? 'ov-sr' : 'ov-facts'}>
        <span>Depth {row.depth ?? 'unknown'}</span>
        <span>{mode[row.mode]}</span>
        <strong>{duration(row)}</strong>
        <span data-exception={exception(row)}>Exception {exception(row)}</span>
        <span>Start {start(row)}{row.executionStart && ' UTC'}</span>
      </span>
    </button>
  )
}

type Item = { level: number } & ({ op: Operation } | { row: TraceRow })

// Render a depth-first outline without recursive calls or a nested DOM of
// unbounded depth. The worker decides parentage on the entire investigation.
// If a parent is hidden, show the child independently and preserve the reason.
function outline(rows: TraceRow[], operations: Operation[]) {
  const visible = new Map(rows.map(row => [row.traceLogId, row]))
  const roots: Operation[] = []
  const children = new Map<string, Operation[]>()
  const represented = new Set<string>()
  for (const op of operations) {
    if (!op.executions.some(id => visible.has(id))) continue
    for (const id of op.executions) represented.add(id)
    if (!op.parentId || !visible.has(op.parentId)) roots.push(op)
    else {
      const nested = children.get(op.parentId) ?? []
      nested.push(op)
      children.set(op.parentId, nested)
    }
  }
  const items: Item[] = []
  // Preserve pinned matches and the flat fallback while the worker is pending.
  for (const row of rows) if (!represented.has(row.traceLogId)) items.push({ row, level: 0 })
  const stack: Item[] = roots.reverse().map(op => ({ op, level: 0 }))
  while (stack.length) {
    const item = stack.pop()!
    items.push(item)
    const level = item.level + 1
    if ('op' in item) {
      for (const id of item.op.executions.toReversed()) {
        const row = visible.get(id)
        if (row) stack.push({ row, level })
      }
    } else {
      const nested = children.get(item.row.traceLogId)
      if (nested) for (const op of nested.toReversed()) stack.push({ op, level })
    }
  }
  return { items, visible }
}

function RequestHeader({ op, visible }: { op: Operation, visible: Map<string, TraceRow> }) {
  const parent = op.parentId && visible.get(op.parentId)
  return (
    <div className="ov-request">
      <div className="ov-heading">
        <BranchFork16Regular /><strong>{op.message} · {op.entity}</strong>
        <span className="ov-badge" data-evidence={op.evidence}>{reason[op.reasonKind]}</span>
        <span>Request ID <code title={op.requestId ?? undefined}>{op.requestId ? shortId(op.requestId) : 'Unknown'}</code></span>
      </div>
      {op.parentId && <div className="ov-caller">
        {op.mode === 'async' ? 'Queued by' : 'Caller'} {parent ? parent.typeName : '(outside view)'} <code>{shortId(op.parentId)}</code>
      </div>}
      <p>{op.reason}</p>
      {!op.parentId && op.candidates.length > 0 && <div className="ov-candidates">
        Possible callers {op.candidates.map(id =>
          <code key={id} title={id}>{shortId(id)}{!visible.has(id) && ' (outside view)'}</code>)}
      </div>}
    </div>
  )
}

export function OperationTree(view: ViewProps) {
  const { rows, graph } = view
  const { items, visible } = useMemo(() => outline(rows, graph?.operations ?? []), [rows, graph])
  return (
    <ol className="ov-outline" role="list" aria-label="Operation tree">
      {items.map(item => (
        <li key={'op' in item ? item.op.id : item.row.traceLogId} aria-level={item.level + 1}
          style={{ '--ov-level': Math.min(item.level, 10) } as CSSProperties}>
          {'op' in item ? <RequestHeader op={item.op} visible={visible} /> : <ExecutionButton row={item.row} view={view} />}
        </li>
      ))}
    </ol>
  )
}

const columns = ['Name', 'Start', 'Duration', 'Depth', 'Mode', 'Exception'] as const
type Column = typeof columns[number]
function value(row: TraceRow, column: Column) {
  switch (column) {
    case 'Name': return row.typeName
    // All source timestamps are UTC. Preserve sub-millisecond precision.
    case 'Start': return row.executionStart
      ? row.executionStart.slice(0, 19) + row.executionStart.slice(20, -1).padEnd(7, '0') : null
    case 'Duration': return row.executionDurationMs
    case 'Depth': return row.depth
    case 'Mode': return row.mode === 'unknown' ? null : row.mode
    case 'Exception': return row.hasException
  }
}

export function ExecutionList(view: ViewProps) {
  const [sort, setSort] = useState<{ key: Column, ascending: boolean }>({ key: 'Start', ascending: true })
  const rows = useMemo(() => view.rows.toSorted((a, b) => {
    const x = value(a, sort.key)
    const y = value(b, sort.key)
    if (x === y) return 0
    if (x === null) return 1
    if (y === null) return -1
    const order = typeof x === 'string' ? x.localeCompare(String(y), 'en') : Number(x) - Number(y)
    return sort.ascending ? order : -order
  }), [view.rows, sort])
  return (
    <div className="ov-table-wrap">
      <table className="ov-table" aria-label="Executions">
        <thead><tr>{columns.map(column => {
          const active = sort.key === column
          const Icon = !active ? ArrowSort16Regular : sort.ascending ? ArrowUp16Regular : ArrowDown16Regular
          return (
            <th key={column} scope="col" aria-sort={active ? sort.ascending ? 'ascending' : 'descending' : 'none'}>
              <button type="button" aria-label={'Sort by ' + column}
                onClick={() => setSort({ key: column, ascending: !active || !sort.ascending })}>
                {column}{column === 'Start' && ' UTC'}<Icon />
              </button>
            </th>
          )
        })}</tr></thead>
        <tbody>{rows.map(row => (
          <tr key={row.traceLogId} data-selected={view.selected === row.traceLogId}>
            <td><ExecutionButton row={row} view={view} compact /></td>
            <td data-title="Start UTC">{start(row)}</td>
            <td data-title="Duration">{duration(row)}</td>
            <td data-title="Depth">{row.depth ?? 'Unknown'}</td>
            <td data-title="Mode">{mode[row.mode]}</td>
            <td data-title="Exception" data-exception={exception(row)}>{exception(row)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}
