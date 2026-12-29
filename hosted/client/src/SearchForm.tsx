import { useState, type FormEvent } from 'react'
import { Button } from '@fluentui/react-components'
import { Filter20Regular, Search20Regular } from '@fluentui/react-icons'
import type { Search } from './controller.ts'

const modes = { createdOn: 'Creation time', correlationId: 'Correlation ID', requestId: 'Request ID', traceLogId: 'Trace log ID' }
const presets = [['15', 'Last 15 minutes'], ['60', 'Last hour'], ['360', 'Last 6 hours'], ['1440', 'Last 24 hours'], ['custom', 'Custom range']]
const stringFields = [
  ['classPrefix', 'Class prefix', 256], ['message', 'Message', 128], ['primaryTable', 'Primary table', 128]
] as const
const numberFields = [['minDepth', 'Minimum depth', 1], ['minDurationMs', 'Minimum duration (ms)', 0]] as const
const lookups = [
  ['mode', 'Mode', [['synchronous', 'Synchronous'], ['asynchronous', 'Asynchronous']]],
  ['exceptionPresence', 'Exception', [['present', 'Present'], ['absent', 'Absent']]]
] as const

export function scopeLabel(query: Search) {
  if (query.kind !== 'createdOn') return modes[query.kind] + ' · ' + query.id + ' · All retained dates'
  const predicates = { ...query.predicates }
  const filters = [...stringFields, ...numberFields, ...lookups].flatMap(([key, label]) =>
    predicates[key] === undefined ? [] : [label + ' = ' + predicates[key]])
  return ['Created ' + query.from.replace('T', ' ').slice(0, -1) + ' to ' +
    query.to.replace('T', ' ').slice(0, -1) + ' UTC (end excluded)', ...filters].join(' · ')
}

export function SearchForm({ submit, disabled }: { submit: (query: Search) => void, disabled: boolean }) {
  const [kind, setKind] = useState<Search['kind']>('createdOn')
  const [window, setWindow] = useState('60')
  const [filters, setFilters] = useState(false)
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)
  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const values = new FormData(event.currentTarget)
    const value = (name: string) => String(values.get(name) ?? '')
    if (kind !== 'createdOn') {
      const id = value('identifier').trim()
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) || /^0{8}-(?:0{4}-){3}0{12}$/.test(id))
        return setError('Enter a nonzero GUID for ' + modes[kind] + '.')
      return submit({ kind, id: id.toLowerCase() })
    }
    const to = window === 'custom' ? Date.parse(value('to') + 'Z') : Date.now()
    const from = window === 'custom' ? Date.parse(value('from') + 'Z') : to - Number(window) * 60000
    if (!(to > from && to - from <= 86400000))
      return setError('Choose an end after the start, up to 24 hours later. Both times use UTC.')
    const predicates = Object.fromEntries([...stringFields, ...numberFields, ...lookups]
      .filter(([key]) => value(key) !== '')
      .map(([key]) => [key, key === 'minDepth' || key === 'minDurationMs' ? Number(value(key)) : value(key)]))
    submit({ kind, from: new Date(from).toISOString(), to: new Date(to).toISOString(),
      ...(Object.keys(predicates).length ? { predicates } : {}) })
    setFilters(false)
  }

  return <form className="te-form" onSubmit={onSearch} onChange={() => setError('')} autoComplete="off">
    <fieldset disabled={disabled}>
      <div className="te-tools">
        <label>Search by
          <select value={kind} onChange={e => {
            setKind(e.target.value as Search['kind'])
            setCount(0)
            setFilters(false)
          }}>{Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </label>
        {kind === 'createdOn' ? <>
          <label>Time range · UTC
            <select value={window} onChange={e => setWindow(e.target.value)}>
              {presets.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </label>
          {window === 'custom' && <>
            <label>From UTC<input required type="datetime-local" step="0.001" name="from" /></label>
            <label>To UTC<input required type="datetime-local" step="0.001" name="to" /></label>
          </>}
          <Button type="button" aria-label="Filters" aria-expanded={filters} aria-controls="te-filters"
            icon={<Filter20Regular />} onClick={() => setFilters(!filters)}>Filters{count ? ' (' + count + ')' : ''}</Button>
        </> : <label className="te-identifier">Identifier
          <input name="identifier" spellCheck={false} placeholder="00000000-0000-0000-0000-000000000000" />
        </label>}
        <Button type="submit" disabled={disabled} appearance="primary" icon={<Search20Regular />}>Search</Button>
      </div>
      {kind === 'createdOn' ? <div id="te-filters" hidden={!filters} onInvalid={e => {
        e.preventDefault()
        setFilters(true)
        setError('Check the depth and duration. Enter whole numbers within the allowed range.')
        const input = e.target as HTMLInputElement
        requestAnimationFrame(() => input.focus())
      }} onChange={e => {
        const values = new FormData(e.currentTarget.closest('form')!)
        setCount([...stringFields, ...numberFields, ...lookups].filter(([key]) => values.get(key)).length)
      }}>
        {stringFields.map(([key, name, max]) =>
          <label key={key}>{name}<input name={key} maxLength={max} placeholder="Any" /></label>)}
        {lookups.map(([key, name, options]) =>
          <label key={key}>{name}<select name={key}><option value="">Any</option>
            {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>)}
        {numberFields.map(([key, name, min]) => <label key={key}>{name}
          <input name={key} type="number" min={min} max="2147483647" step={1} placeholder="Any" /></label>)}
        <Button type="button" appearance="subtle" onClick={e => {
          const inputs = e.currentTarget.parentElement!.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')
          inputs.forEach(input => { input.value = '' })
          setCount(0)
          setError('')
        }}>Clear filters</Button>
      </div> : <p>Exact IDs search all retained dates. The time window and filters do not apply.</p>}
      {error && <p className="te-error" role="alert">{error}</p>}
    </fieldset>
  </form>
}
