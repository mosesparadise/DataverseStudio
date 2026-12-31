import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@fluentui/react-components'
import {
  Delete16Regular, Dismiss16Regular, Edit16Regular, Filter20Regular,
  FolderOpen20Regular, LockClosed16Regular, Save16Regular, Search20Regular
} from '@fluentui/react-icons'
import type { Search, SearchTemplate, StudioController } from './controller.ts'
import './saved-views.css'

const modes = { createdOn: 'Creation time', correlationId: 'Correlation ID', requestId: 'Request ID', traceLogId: 'Trace log ID' }
const presets = [['15', 'Last 15 minutes'], ['60', 'Last hour'], ['360', 'Last 6 hours'], ['1440', 'Last 24 hours'], ['custom', 'Custom range']]
const stringFields = [
  ['classPrefix', 'Class prefix', 256], ['message', 'Message', 128], ['primaryTable', 'Primary table', 128],
  ['stepId', 'Registration step ID', 36]
] as const
const numberFields = [
  ['minDepth', 'Minimum depth', 1], ['maxDepth', 'Max depth', 1], ['minDurationMs', 'Minimum duration (ms)', 0]
] as const
const lookups = [
  ['mode', 'Mode', [['synchronous', 'Synchronous'], ['asynchronous', 'Asynchronous']]],
  ['exceptionPresence', 'Exception', [['present', 'Present'], ['absent', 'Absent']]]
] as const
const fields = [...stringFields, ...numberFields, ...lookups]
type Filter = typeof fields[number][0]
type Criteria = Partial<Record<Filter, string>>
type View = { id: string, name: string }
type ViewCommand = Parameters<StudioController['manageViews']>[0]
const guid = (id: string) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) && !/^0{8}-(?:0{4}-){3}0{12}$/.test(id)

export function scopeLabel(query: Search) {
  if (query.kind !== 'createdOn') return modes[query.kind] + ' · ' + query.id + ' · All retained dates'
  const predicates = { ...query.predicates }
  const filters = fields.flatMap(([key, label]) =>
    predicates[key] === undefined ? [] : [label + ' = ' + predicates[key]])
  return ['Created ' + query.from.replace('T', ' ').slice(0, -1) + ' to ' +
    query.to.replace('T', ' ').slice(0, -1) + ' UTC (end excluded)', ...filters].join(' · ')
}

// Compute relative dates only at the point of submission, including after an
// authorized view lookup. A subsequent page of that read keeps its original dates.
function materialize(template: SearchTemplate): Search {
  if (!('minutes' in template)) return template
  const { minutes, ...search } = template
  const now = Date.now()
  return { ...search, from: new Date(now - minutes * 60_000).toISOString(), to: new Date(now).toISOString() }
}

export function SearchForm({ controller, submit, disabled }: {
  controller: StudioController, submit: (query: Search) => void, disabled: boolean
}) {
  const enhanced = controller.hasFeature('views')
  const form = useRef<HTMLFormElement>(null)
  const [kind, setKind] = useState<Search['kind']>('createdOn')
  const [range, setRange] = useState('60')
  const [filters, setFilters] = useState(false)
  const [error, setError] = useState('')
  const [criteria, setCriteria] = useState<Criteria>({})
  const [identifier, setIdentifier] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [showViews, setShowViews] = useState(false)
  const [opening, setOpening] = useState(false)
  const chips = fields.filter(([key]) => criteria[key])

  function readTemplate(): SearchTemplate | undefined {
    setError('')
    if (!form.current?.reportValidity()) return
    const values = new FormData(form.current)
    const value = (name: string) => String(values.get(name) ?? '')
    if (kind !== 'createdOn') {
      const id = value('identifier').trim()
      if (!guid(id)) {
        setError('Enter a nonzero GUID for ' + modes[kind] + '.')
        return
      }
      return { kind, id: id.toLowerCase() }
    }
    const step = value('stepId').trim()
    if (value('stepId') && !guid(step)) {
      setFilters(true)
      setError('Enter a nonzero GUID for the registration step ID.')
      return
    }
    if (value('maxDepth') && Number(value('minDepth')) > Number(value('maxDepth'))) {
      setFilters(true)
      setError('Max depth must be at least the minimum depth.')
      return
    }
    const predicates = Object.fromEntries(fields.filter(([key]) => value(key) !== '').map(([key]) => {
      if (key === 'stepId') return [key, step.toLowerCase()]
      return [key, numberFields.some(([field]) => field === key) ? Number(value(key)) : value(key)]
    }))
    const extra = Object.keys(predicates).length ? { predicates } : {}
    if (range !== 'custom') return { kind, minutes: Number(range) as 15 | 60 | 360 | 1440, ...extra }

    const start = Date.parse(value('from') + 'Z')
    const end = Date.parse(value('to') + 'Z')
    if (!(end > start && end - start <= 86_400_000)) {
      setError('Choose an end after the start, up to 24 hours later. Both times use UTC.')
      return
    }
    return { kind, from: new Date(start).toISOString(), to: new Date(end).toISOString(), ...extra }
  }

  function run(template: SearchTemplate) {
    setError('')
    setFilters(false)
    setShowViews(false)
    submit(materialize(template))
  }

  function restore(template: SearchTemplate) {
    if (!form.current || !controller.hasFeature('views') || controller.retryAt > Date.now()) return
    setKind(template.kind)
    setRange('minutes' in template ? String(template.minutes) : 'from' in template ? 'custom' : '60')
    setFrom('from' in template ? template.from.slice(0, -1) : '')
    setTo('to' in template ? template.to.slice(0, -1) : '')
    setIdentifier('id' in template ? template.id : '')
    setCriteria(Object.fromEntries(Object.entries(template.kind === 'createdOn' ? template.predicates ?? {} : {})
      .map(([key, value]) => [key, String(value)])))
    run(template)
    requestAnimationFrame(() => form.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus())
  }

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || opening) return
    const template = readTemplate()
    if (template) run(template)
  }

  function remove(key: Filter) {
    setCriteria({ ...criteria, [key]: '' })
    setError('')
    form.current?.querySelector<HTMLButtonElement>('[aria-controls=te-filters]')?.focus()
  }

  return <div className="te-form">
    <form ref={form} onSubmit={onSearch} onChange={() => setError('')} autoComplete="off">
      <fieldset disabled={disabled || opening}>
        <div className="te-tools">
          <label>Search by
            <select value={kind} onChange={e => {
              setKind(e.target.value as Search['kind'])
              setCriteria({})
              setFilters(false)
              setIdentifier('')
              setFrom('')
              setTo('')
            }}>{Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          </label>
          {kind === 'createdOn' ? <>
            <label>Time range · UTC
              <select value={range} onChange={e => setRange(e.target.value)}>
                {presets.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
            {range === 'custom' && <>
              <label>From UTC<input required type="datetime-local" step="0.001" name="from" value={from}
                onChange={e => setFrom(e.target.value)} /></label>
              <label>To UTC<input required type="datetime-local" step="0.001" name="to" value={to}
                onChange={e => setTo(e.target.value)} /></label>
            </>}
            <Button type="button" aria-label="Filters" aria-expanded={filters} aria-controls="te-filters"
              icon={<Filter20Regular />} onClick={() => setFilters(!filters)}>Filters{chips.length > 0 &&
                <span aria-hidden="true">&nbsp;({chips.length})</span>}</Button>
          </> : <label className="te-identifier">Identifier
            <input name="identifier" spellCheck={false} value={identifier} onChange={e => setIdentifier(e.target.value)}
              placeholder="00000000-0000-0000-0000-000000000000" />
          </label>}
          {enhanced && <Button type="button" aria-expanded={showViews} aria-controls="te-views" icon={<FolderOpen20Regular />}
            onClick={() => setShowViews(!showViews)}>Saved views</Button>}
          {import.meta.env.MODE === 'desktop' && controller.hasFeature('samples') &&
            <Button type="button" onClick={() => restore({ kind: 'traceLogId', id: 'f60d32c2-d769-4d2e-ac57-9d37f1157d0d' })}>
              Run sample trace
            </Button>}
          <Button type="submit" disabled={disabled || opening} appearance="primary" icon={<Search20Regular />}>Search</Button>
        </div>
        {kind === 'createdOn' ? <div id="te-filters" hidden={!filters} onInvalid={e => {
          e.preventDefault()
          setFilters(true)
          setError('Check the depth and duration. Enter whole numbers within the allowed range.')
          const input = e.target as HTMLInputElement
          requestAnimationFrame(() => input.focus())
        }}>
          {stringFields.map(([key, name, max]) => (enhanced || key !== 'stepId') &&
            <label key={key}>{name}<input name={key} maxLength={max} placeholder={key === 'stepId' ? 'Any step GUID' : 'Any'}
              value={criteria[key] ?? ''} onChange={e => setCriteria({ ...criteria, [key]: e.target.value })} /></label>)}
          {lookups.map(([key, name, options]) =>
            <label key={key}>{name}<select name={key} value={criteria[key] ?? ''}
              onChange={e => setCriteria({ ...criteria, [key]: e.target.value })}><option value="">Any</option>
              {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>)}
          {numberFields.map(([key, name, min]) => (enhanced || key !== 'maxDepth') && <label key={key}>{name}
            <input name={key} type="number" min={min} max="2147483647" step={1} placeholder="Any"
              value={criteria[key] ?? ''} onChange={e => setCriteria({ ...criteria, [key]: e.target.value })} /></label>)}
          <Button type="button" appearance="subtle" onClick={() => {
            setCriteria({})
            setError('')
          }}>Clear filters</Button>
        </div> : <p>Exact IDs search all retained dates. The time window and filters do not apply.</p>}
        {enhanced && chips.length > 0 && <div className="sv-chips" role="group" aria-label="Search filters">
          {chips.map(([key, label]) => <button type="button" key={key} onClick={() => remove(key)}>
            <span><span className="ds-sr">Remove </span>{label} = {criteria[key]}</span><Dismiss16Regular />
          </button>)}
        </div>}
        {error && <p className="te-error" role="alert">{error}</p>}
      </fieldset>
    </form>
    {enhanced && <div id="te-views">
      {showViews && <SavedViews controller={controller} disabled={disabled} readTemplate={readTemplate}
        restore={restore} setOpening={setOpening} />}
    </div>}
  </div>
}

function SavedViews({ controller, disabled, readTemplate, restore, setOpening }: {
  controller: StudioController, disabled: boolean, readTemplate: () => SearchTemplate | undefined,
  restore: (query: SearchTemplate) => void, setOpening: (busy: boolean) => void
}) {
  const panel = useRef<HTMLElement>(null)
  const [views, setViews] = useState<View[]>([])
  const [editing, setEditing] = useState<{ view: View, action: 'rename' | 'delete' }>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function manage(command: ViewCommand) {
    if (busy || disabled) return
    setError('')
    setMessage('')
    setBusy(true)
    if (command.action === 'open') setOpening(true)
    try {
      const result = await controller.manageViews(command)
      if (!panel.current) return
      if ('query' in result) {
        restore(result.query)
        return
      }
      setViews(result.views)
      if (command.action !== 'list') {
        setEditing(undefined)
        setName('')
        setMessage(command.action === 'save' ? 'View saved.' : command.action === 'rename' ? 'View renamed.' : 'View deleted.')
        requestAnimationFrame(() => panel.current?.querySelector('input')?.focus())
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update saved views.')
    } finally {
      if (command.action === 'open') setOpening(false)
      setBusy(false)
    }
  }

  useEffect(() => { void manage({ action: 'list' }) }, [])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (editing) return
    const query = readTemplate()
    if (query) void manage({ action: 'save', name: name.trim(), query })
  }

  return <section ref={panel} className="sv-panel" aria-label="Saved views">
    <div className="sv-heading">
      <div>
        <h2><LockClosed16Regular />Private views</h2>
        <p id="sv-policy">Save up to 20 searches for this account and environment. Criteria expire after 24 hours or on service restart. Opening a view runs a new search.</p>
      </div>
      <form onSubmit={save} autoComplete="off">
        <label>View name<input placeholder="e.g. Slow plug-ins" required maxLength={60} aria-describedby="sv-policy"
          value={name} disabled={disabled || busy || !!editing} onChange={e => setName(e.target.value)} /></label>
        <Button icon={<Save16Regular />} type="submit" disabled={disabled || busy || !!editing || !name.trim() || views.length >= 20}>
          Save view</Button>
      </form>
    </div>
    <div role="status">{busy ? 'Updating views…' : message}</div>
    {error && <p role="alert" className="te-error">{error}</p>}
    {views.length > 0 && <ul>{views.map(view => (
      <li key={view.id}>
        {editing?.view.id === view.id ? <form autoComplete="off" onSubmit={e => {
          e.preventDefault()
          if (editing.action === 'delete') void manage({ action: 'delete', id: view.id })
          else {
            const updated = String(new FormData(e.currentTarget).get('rename')).trim()
            if (updated) void manage({ action: 'rename', id: view.id, name: updated })
            else setError('Enter a view name.')
          }
        }}>
          {editing.action === 'rename' ? <label>New view name
            <input name="rename" autoFocus required maxLength={60} defaultValue={view.name} disabled={disabled || busy} /></label> :
            <strong>Delete “{view.name}”?</strong>}
          <Button type="submit" className={editing.action === 'delete' ? 'sv-delete' : ''} disabled={disabled || busy}>
            {editing.action === 'delete' ? 'Delete view' : 'Save changes'}</Button>
          <Button type="button" appearance="subtle" autoFocus={editing.action === 'delete'} disabled={busy}
            onClick={() => {
              setEditing(undefined)
              setError('')
              requestAnimationFrame(() => panel.current?.querySelector('input')?.focus())
            }}>Cancel</Button>
        </form> : <>
          <button className="sv-open" type="button" disabled={disabled || busy || !!editing}
            onClick={() => void manage({ action: 'open', id: view.id })}>
            <Search20Regular /><span><span className="ds-sr">Open </span>{view.name}</span>
          </button>
          <Button type="button" appearance="subtle" icon={<Edit16Regular />} aria-label={'Rename ' + view.name}
            disabled={disabled || busy || !!editing} onClick={() => {
              setEditing({ view, action: 'rename' })
              setError('')
              setMessage('')
            }}>Rename</Button>
          <Button type="button" appearance="subtle" icon={<Delete16Regular />} aria-label={'Delete ' + view.name}
            disabled={disabled || busy || !!editing} onClick={() => {
              setEditing({ view, action: 'delete' })
              setError('')
              setMessage('')
            }}>Delete</Button>
        </>}
      </li>
    ))}</ul>}
  </section>
}
