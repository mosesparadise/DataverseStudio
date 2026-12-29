import { useId, useRef, useState } from 'react'
import { Button } from '@fluentui/react-components'
import { Bookmark16Filled, Bookmark16Regular, Bookmark20Regular, SplitVertical16Regular } from '@fluentui/react-icons'
import { distinctGroups, type TraceTarget } from './links.ts'
import './bookmarks.css'

export type Bookmark = { target: TraceTarget, note: string, label: string }
type Store = { entries: Bookmark[], update: (next: Bookmark[]) => void }
type Actions = {
  reopen: (target: TraceTarget) => void
  compare: (left: TraceTarget, right: TraceTarget) => void
  disabled: boolean
}
const lifetime = 'Bookmarks and private notes stay in this tab only. They clear on reload, leaving the page, disconnect or account change.'
const keyOf = (target: TraceTarget) => [target.profileKey, target.organizationId, target.traceLogId].join('/')


function NoteForm({ note, save, close }: { note: string, save: (value: string) => void, close: () => void }) {
  const id = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  return <form className="bm-note" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    save(input.current!.value)
    close()
  }} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  }}>
    <label>Private note
      <textarea ref={input} autoFocus rows={3} maxLength={2000} spellCheck={false} autoComplete="off" autoCorrect="off"
        aria-describedby={id} defaultValue={note} placeholder="Optional. Omit credentials and sensitive data." />
    </label>
    <p id={id}>{lifetime} Up to 2,000 characters.</p>
    <Button size="small" type="submit" appearance="primary">Save bookmark</Button>
    <Button size="small" type="button" onClick={close}>Cancel</Button>
  </form>
}

export function BookmarkAction({ entries, update, target, label }: Store & { target: TraceTarget, label: string }) {
  const key = keyOf(target)
  const saved = entries.find(entry => keyOf(entry.target) === key)
  const [draft, setDraft] = useState<{ key: string, source?: Bookmark } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // A different selection or a concurrent edit/deletion invalidates the original draft.
  if (draft && (draft.key !== key || draft.source !== saved)) setDraft(null)
  return <div className="bm-action">
    <Button type="button" size="small" ref={trigger} aria-expanded={!!draft}
      icon={saved ? <Bookmark16Filled /> : <Bookmark16Regular />}
      onClick={() => setDraft(draft ? null : { key, source: saved })}>
      {saved ? 'Edit bookmark' : 'Bookmark'}
    </Button>
    <span role="status">{saved ? 'Saved in this tab' : 'Keep this execution with an optional note.'}</span>
    {draft && <NoteForm note={saved?.note ?? ''} close={() => { setDraft(null); trigger.current?.focus() }}
      save={note => {
        const next = { target, label, note }
        update(saved ? entries.map(entry => entry === saved ? next : entry) : [...entries, next])
      }} />}
  </div>
}

export function Bookmarks({ entries, update, reopen, compare, disabled }: Store & Actions) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  function close() {
    setExpanded(false)
    trigger.current?.focus()
  }
  return <>
    <Button type="button" ref={trigger} className="bm-trigger" icon={<Bookmark20Regular />}
      aria-expanded={expanded} aria-controls={expanded ? id : undefined} onClick={() => setExpanded(!expanded)}>
      Bookmarks{entries.length > 0 && <span aria-hidden="true">{entries.length}</span>}
    </Button>
    {expanded && <section id={id} className="bm-panel" aria-label="Session bookmarks" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); close() }
    }}>
      <h2>Session bookmarks</h2>
      <p>{lifetime}</p>
      {entries.length === 0 ? <p>Open an execution and choose Bookmark to keep it here.</p> :
        <BookmarkList entries={entries} update={update} disabled={disabled} afterDelete={() => trigger.current?.focus()}
          reopen={target => { close(); reopen(target) }} compare={(left, right) => { close(); compare(left, right) }} />}
    </section>}
  </>
}

function BookmarkList({ entries, update, reopen, compare, disabled, afterDelete }: Store & Actions & { afterDelete: () => void }) {
  const [selection, setSelection] = useState<string[]>([])
  const [action, setAction] = useState<{ entry: Bookmark, mode: 'edit' | 'delete' } | null>(null)
  const active = useRef<HTMLLIElement>(null)
  if (action && !entries.includes(action.entry)) setAction(null)
  function cancel() {
    active.current?.focus()
    setAction(null)
  }
  const [left, right] = selection.map(key => entries.find(entry => keyOf(entry.target) === key)?.target)
  const ready = left && right && distinctGroups(left, right)
  return <>
    <ul>
      {entries.map(entry => {
        const { label, note, target } = entry
        const key = keyOf(target)
        const selected = selection.indexOf(key)
        const mode = action?.entry === entry && action.mode
        return <li key={key} ref={mode ? active : undefined} tabIndex={-1}>
          <label className="bm-select">
            <input type="checkbox" aria-label={'Select ' + label} checked={selected !== -1}
              disabled={selected === -1 && !!left && (!!right || !distinctGroups(left, target))}
              onChange={e => setSelection(e.target.checked ? [...selection, key] : selection.filter(item => item !== key))} />
            <span><strong>{label}</strong>
              <code>{target.traceLogId}</code>
              {note && !mode && <span className="bm-text">{note}</span>}
            </span>
            {selected !== -1 && <b>{selected === 0 ? 'A' : 'B'}</b>}
          </label>
          {mode === 'edit' ? <NoteForm note={note} close={cancel}
            save={value => update(entries.map(item => item === entry ? { ...entry, note: value } : item))} /> :
            mode === 'delete' ? <>
              <strong>Delete this bookmark and note?</strong>
              <Button size="small" type="button" className="bm-delete" onClick={() => {
                setSelection(selection.filter(item => item !== key))
                setAction(null)
                update(entries.filter(item => item !== entry))
                afterDelete()
              }}>Delete bookmark</Button>
              <Button size="small" type="button" autoFocus onClick={cancel}>Cancel</Button>
            </> : <>
              <Button type="button" size="small" aria-label={'Reopen ' + label} disabled={disabled}
                onClick={() => reopen(target)}>Reopen</Button>
              <Button type="button" size="small" aria-label={'Edit ' + label}
                onClick={() => setAction({ entry, mode: 'edit' })}>Edit</Button>
              <Button type="button" size="small" aria-label={'Delete ' + label}
                onClick={() => setAction({ entry, mode: 'delete' })}>Delete</Button>
            </>}
        </li>
      })}
    </ul>
    <div className="bm-footer">
      <p>Select two different groups in the same environment. Studio checks access and reads each group again.</p>
      <Button type="button" appearance="primary" icon={<SplitVertical16Regular />} disabled={disabled || !ready}
        onClick={() => { if (ready) compare(left, right) }}>Compare</Button>
    </div>
  </>
}
