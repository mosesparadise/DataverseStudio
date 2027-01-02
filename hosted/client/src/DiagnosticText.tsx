import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { Button } from '@fluentui/react-components'
import { ArrowDown16Regular, ArrowUp16Regular, ChevronDown16Regular, ChevronUp16Regular } from '@fluentui/react-icons'
import { classifyLine, exceptionSummary } from './diagnostics.ts'
import type { Detail } from './detail.ts'

export const initialView = { query: '', index: 0, line: -1, wrap: true, source: false }
type View = typeof initialView

type Props = {
  detail: Detail
  view: View
  update: (next: View) => void
  position: RefObject<{ progress: number, left: number, follow: boolean }>
}

function analyze(text: string, exception: boolean) {
  // Keep delimiters in the original text. Split only on actual line endings.
  const lines = text.split(/\r\n?|\n/)
  const rich = lines.length <= 2500
  const summary = exception ? exceptionSummary(lines) : null
  let start = 0
  const issues: number[] = [], frames: number[] = []
  let warnings = 0, errors = 0
  const rows = lines.map((line, index) => {
    const kind = classifyLine(line)
    if (kind === 'frame') frames.push(index)
    if (kind === 'warning') warnings++
    if (kind === 'error') errors++
    if (kind === 'error' || kind === 'warning' || kind === 'inner') issues.push(index)
    const offset = start
    start += line.length
    if (text[start] === '\r') start++
    if (text[start] === '\n') start++
    return { kind, offset, source: text.slice(offset, start) }
  })
  return { rich, rows, lines: lines.length, summary, issues, frames, warnings, errors }
}

function highlight(text: string, offset: number, size: number) {
  if (offset < 0 || offset >= text.length) return text
  return <>{text.slice(0, offset)}<mark>{text.slice(offset, offset + size)}</mark>{text.slice(offset + size)}</>
}

export function DiagnosticText({ detail, view, update, position }: Props) {
  const { field, value } = detail
  const text = value.text ?? ''
  const data = useMemo(() => analyze(text, field === 'exceptionDetails'), [field, text])
  const { summary, issues, frames, warnings, errors } = data
  const { query, index, line, wrap } = view
  const active = data.rows[line]
  const isFrame = active?.kind === 'frame'
  const targets = isFrame ? frames : issues
  const announcement = active && (isFrame ? 'Frame ' : 'Issue ') +
    (targets.indexOf(line) + 1) + ' of ' + targets.length + ' · line ' + (line + 1)
  const source = view.source || !data.rich
  const samples = value.state === 'synthetic'
  const name = (samples ? 'Synthetic ' : 'Masked ') + (field === 'messageBlock' ? 'trace messages' : 'exception')
  const pane = useRef<HTMLPreElement>(null)
  const lastView = useRef(view)
  const positions = useMemo(() => {
    const found: number[] = []
    if (query) for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) found.push(i)
    return found
  }, [text, query])
  const offset = positions[index] ?? -1

  // Restoring the same field in the dialog must not issue another read.
  useLayoutEffect(() => {
    const node = pane.current
    if (!node) return
    node.scrollTop = position.current.progress * (node.scrollHeight - node.clientHeight)
    node.scrollLeft = position.current.left
  }, [position])
  useLayoutEffect(() => {
    const node = pane.current
    const navigating = lastView.current !== view
    lastView.current = view
    if (!navigating && !position.current.follow) return
    const target = node?.querySelector('mark, [data-active="true"]')
    if (!node || !target) return
    const rect = target.getBoundingClientRect(), frame = node.getBoundingClientRect()
    node.scrollTop += rect.top - frame.top - (frame.height - Math.min(rect.height, 30)) / 2
    if (rect.left < frame.left || rect.right > frame.right)
      node.scrollLeft += rect.left - frame.left - 55
  }, [view, position])

  function move(step: number) {
    if (positions.length) update({ ...view, index: (index + step + positions.length) % positions.length })
  }
  function next(targets: number[]) {
    update({ ...view, source: false, query: '', index: 0, line: targets.find(i => i > line) ?? targets[0] })
  }
  function edge(bottom: boolean) {
    const node = pane.current
    if (node) node.scrollTo(0, bottom ? node.scrollHeight : 0)
  }

  return <>
    {summary && (summary.type || summary.message || summary.code) &&
      <div className="di-exception">
        <div>{summary.message && <strong>{summary.message}</strong>}
          {summary.type && <span>{summary.type}</span>}</div>
        {summary.code && <code>{summary.code}</code>}
      </div>}
    <div className="di-switches">
      {data.rich ? <div className="di-format" role="group" aria-label="Text display">
        <button aria-pressed={!source} onClick={() => update({ ...view, source: false })}>Formatted</button>
        <button aria-pressed={source} onClick={() => update({ ...view, source: true })}>Source</button>
      </div> : <span>Source view for long logs</span>}
      <span>{data.lines.toLocaleString('en-US')} {data.lines === 1 ? 'line' : 'lines'}</span>
      {warnings > 0 && <span className="di-count warn">{warnings} {warnings === 1 ? 'warning' : 'warnings'}</span>}
      {errors > 0 && <span className="di-count error">{errors} {errors === 1 ? 'error' : 'errors'}</span>}
      {frames.length > 0 && <span>{frames.length} {frames.length === 1 ? 'frame' : 'frames'}</span>}
      <div className="di-jumps">
        {!!issues.length && <Button size="small" onClick={() => next(issues)}>Next issue</Button>}
        {!!frames.length && <Button size="small" onClick={() => next(frames)}>Next frame</Button>}
      </div>
    </div>
    <div className="di-tools">
      <input type="search" aria-label={samples ? 'Find in text' : 'Find in masked text'} autoComplete="off"
        spellCheck={false} placeholder="Find exact text" value={query} maxLength={100000}
        onChange={e => update({ ...view, query: e.target.value, index: 0, line: -1 })}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1) }
        }} />
      <output aria-live="polite">{query ? (positions.length ? (index + 1) + ' of ' + positions.length : 'No matches') : announcement}</output>
      <div className="di-pair">
        <Button size="small" icon={<ChevronUp16Regular />} aria-label="Previous occurrence"
          disabled={positions.length < 2} onClick={() => move(-1)} />
        <Button size="small" icon={<ChevronDown16Regular />} aria-label="Next occurrence"
          disabled={positions.length < 2} onClick={() => move(1)} />
      </div>
      <label><input type="checkbox" checked={wrap}
        onChange={e => update({ ...view, wrap: e.target.checked })} />Wrap lines</label>
      <div className="di-pair">
        <Button size="small" icon={<ArrowUp16Regular />} onClick={() => edge(false)}>Top</Button>
        <Button size="small" icon={<ArrowDown16Regular />} onClick={() => edge(true)}>Bottom</Button>
      </div>
    </div>
    <pre role="region" tabIndex={0} aria-label={name} data-wrap={wrap} data-source={source} ref={pane}
      onScroll={e => {
        const node = e.currentTarget
        const rect = node.querySelector('mark, [data-active="true"]')?.getBoundingClientRect()
        const frame = node.getBoundingClientRect()
        position.current = {
          progress: node.scrollTop / Math.max(1, node.scrollHeight - node.clientHeight),
          left: node.scrollLeft, follow: !!rect && rect.bottom > frame.top && rect.top < frame.bottom
        }
      }}>
      {source && active ? <>
        {text.slice(0, active.offset)}
        <span data-active="true" data-line={line + 1} data-kind={active.kind}>{active.source}</span>
        {text.slice(active.offset + active.source.length)}
      </> : source ? highlight(text, offset, query.length) : data.rows.map((row, i) =>
        <span key={i} data-line={i + 1} data-kind={row.kind} data-active={line === i}>
          {highlight(row.source, offset - row.offset, query.length)}
        </span>)}
    </pre>
  </>
}
