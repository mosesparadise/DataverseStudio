import { useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@fluentui/react-components'
import { Copy16Regular, Link20Regular, Shield16Regular } from '@fluentui/react-icons'
import { parseLink, traceLink, type TraceTarget } from './links.ts'
import './trace-links.css'

export function OpenLink({ open, disabled }: { open: (target: TraceTarget | null) => void, disabled: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  function close() {
    setExpanded(false)
    trigger.current?.focus()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || !input.current) return
    // Never navigate to the supplied address or keep a copy of the pasted text.
    const target = parseLink(location.origin, input.current.value)
    close()
    open(target)
  }

  return <>
    <Button ref={trigger} type="button" className="tl-trigger" icon={<Link20Regular />} disabled={disabled}
      aria-expanded={expanded} aria-controls={expanded ? id : undefined} onClick={() => setExpanded(!expanded)}>
      Open link</Button>
    {expanded && <form id={id} className="tl-open" autoComplete="off" aria-label="Open a shared trace"
      onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
      <label>Studio link
        <input ref={input} autoFocus required disabled={disabled} aria-describedby={id + '-hint'}
          spellCheck={false} autoCapitalize="none" autoCorrect="off" inputMode="url"
          placeholder="Paste a link from Dataverse Studio" />
      </label>
      <Button type="submit" appearance="primary" disabled={disabled}>Open trace</Button>
      <Button type="button" onClick={close}>Cancel</Button>
      <p id={id + '-hint'}>Links contain sensitive identifiers. Studio checks your current access to the linked environment and execution.</p>
    </form>}
  </>
}

// A late clipboard promise belongs to the selection that initiated it. Replacing
// this subtree also discards any read-only fallback when the selection changes.
export function CopyLink({ target }: { target: TraceTarget }) {
  const key = [target.profileKey, target.organizationId, target.traceLogId, target.correlationId].join(':')
  return <CopySelection key={key} target={target} />
}

function CopySelection({ target }: { target: TraceTarget }) {
  const [state, setState] = useState<'idle' | 'pending' | 'copied' | 'unavailable' | { manual: string }>('idle')
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  async function copy() {
    if (state === 'pending') return
    let link: string
    try {
      link = traceLink(location.origin, target)
      // The desktop loopback port changes on each launch. Open link accepts a
      // portable fragment and always rechecks the recipient's active scope.
      if (import.meta.env.MODE === 'desktop') link = new URL(link).hash
    } catch {
      setState('unavailable')
      return
    }
    setState('pending')
    try {
      await navigator.clipboard.writeText(link)
      setState('copied')
    } catch {
      setState({ manual: link })
    }
  }

  function dismiss() {
    setState('idle')
    trigger.current?.focus()
  }

  return <div className="tl-copy">
    <Button ref={trigger} type="button" size="small" aria-disabled={state === 'pending'}
      icon={<Copy16Regular />} aria-describedby={id} onClick={copy}>Copy link</Button>
    <span className="tl-note" id={id}><Shield16Regular />
      {import.meta.env.MODE === 'desktop'
        ? 'Paste this identifier into Open link in an authorized Studio session. Treat it as sensitive.'
        : 'Share sensitive identifiers only with authorized recipients. Each recipient needs their own access.'}</span>
    <span className="tl-feedback" role="status">
      {state === 'pending' ? 'Copying…' : state === 'copied' ? 'Link copied.' :
        state === 'unavailable' ? 'This execution cannot be linked.' :
        typeof state === 'object' && 'Clipboard unavailable. Select and copy the link below.'}
    </span>
    {typeof state === 'object' && <div className="tl-manual" onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss() }
    }}>
      <label>Trace link
        <input readOnly spellCheck={false} autoComplete="off" value={state.manual} onFocus={e => e.currentTarget.select()} />
      </label>
      <Button type="button" size="small" onClick={dismiss}>Dismiss</Button>
    </div>}
  </div>
}
