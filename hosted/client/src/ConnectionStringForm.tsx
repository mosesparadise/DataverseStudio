import { useRef, useState, type FormEvent } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import {
  ArrowLeft20Regular, Copy16Regular, Database20Regular, ShieldCheckmark20Regular
} from '@fluentui/react-icons'
import { isDesktopGuid, parseDesktopConnection, type DesktopConnection } from './desktopConnection.ts'

type ConnectionRequest = {
  approved: true, origin: string, organizationId?: string
} & ({ mode: 'url' } | { mode: 'connectionString', tenantId: string, clientId: string })

type Props = {
  onBack: () => void
  onChange: () => void
  onConnect: (request: ConnectionRequest) => void
  onCancel: () => void
  waiting: boolean
  urlSignIn: boolean
  error: string | null
}

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

// Reconstruct only supported, validated public settings. Never retain the original string.
function format(connection: DesktopConnection) {
  const fields = ['AuthType=OAuth', 'Url=' + connection.origin]
  if (connection.tenantId) fields.push('TenantId=' + connection.tenantId)
  if (connection.clientId) fields.push('ClientId=' + connection.clientId)
  if (connection.organizationId) fields.push('OrganizationId=' + connection.organizationId)
  return fields.join(';') + ';'
}

function CopySettings({ value }: { value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
    } catch {
      setState('manual')
    }
  }
  return <div className="dp-copy-string">
    <Button type="button" appearance="subtle" icon={<Copy16Regular />} onClick={copy}>Copy connection string</Button>
    <span role="status">{state === 'copied' && 'Copied'}</span>
    {state === 'manual' && <label>Press Ctrl+C to copy the connection string
      <input autoFocus readOnly value={value} onFocus={e => e.currentTarget.select()} />
    </label>}
  </div>
}

export function ConnectionStringForm({ onBack, onChange, onConnect, onCancel, waiting, error, urlSignIn }: Props) {
  const [review, setReview] = useState<DesktopConnection | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [initial, setInitial] = useState('')
  const [approved, setApproved] = useState(false)
  const entry = useRef<HTMLTextAreaElement>(null)

  function reset() {
    setApproved(false)
    setMessage(null)
    onChange()
  }

  function read(event: FormEvent) {
    event.preventDefault()
    const input = entry.current!
    const result = parseDesktopConnection(input.value)
    if (!result.ok) {
      if (result.sensitive) input.value = ''
      setMessage(result.error)
      input.focus()
      return
    }
    reset()
    setInitial('')
    setReview(result.value)
  }

  function template() {
    const input = entry.current!
    reset()
    input.value = 'AuthType=OAuth;\nUrl=https://<organization>.crm.dynamics.com;'
    input.focus()
    input.setSelectionRange(input.value.indexOf('https:'), input.value.length - 1)
  }

  const tenantId = review?.tenantId ?? ''
  const clientId = review?.clientId ?? ''
  const validTenant = isDesktopGuid(tenantId)
  const validClient = isDesktopGuid(clientId)
  // Explicit IDs always stay in advanced mode, even if the user edits or clears them.
  const quick = urlSignIn && review?.tenantId === undefined && review?.clientId === undefined
  const reusable = review && (quick || (validTenant && validClient)) ? format(review) : null

  function back() {
    reset()
    if (!review) return onBack()
    setInitial(format({ ...review, tenantId: validTenant ? review.tenantId : undefined,
      clientId: validClient ? review.clientId : undefined }))
    setReview(null)
  }

  function connect(event: FormEvent) {
    event.preventDefault()
    if (waiting || !review || !approved) return
    if (!quick && (!validTenant || !validClient)) {
      setMessage('Enter the tenant and client IDs as nonzero GUIDs, including hyphens.')
      return
    }
    onConnect({
      approved: true, origin: review.origin,
      ...(quick ? { mode: 'url' as const } : { mode: 'connectionString' as const, tenantId, clientId }),
      ...(review.organizationId ? { organizationId: review.organizationId } : {})
    })
  }

  const notice = (message || error) && <div className="ds-notice" role="alert">{message || error}</div>
  return <div className="ds-landing">
    <section className="dp-settings dp-string" aria-labelledby="desktop-title">
      <div className="dp-topline">
        <Button appearance="subtle" disabled={waiting} icon={<ArrowLeft20Regular />} onClick={back}>Back</Button>
        <span className="ds-kicker">Step {review ? 2 : 1} of 2</span>
      </div>
      {!review ? <form key="paste" onSubmit={read} autoComplete="off">
        <h1 id="desktop-title">Use a connection string</h1>
        <p>Paste an OAuth connection string or just the sandbox URL. {urlSignIn
          ? 'Leave both IDs out to sign in through Studio.' : 'You can fill in missing IDs on the next screen.'}</p>
        <fieldset>
          <div className="dp-topline">
            <label htmlFor="dp-string">Connection string</label>
            <Button type="button" size="small" appearance="transparent" onClick={template}>Use template</Button>
          </div>
          <textarea id="dp-string" autoFocus required ref={entry} defaultValue={initial}
            autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
            aria-describedby="dp-help" aria-invalid={Boolean(message)} rows={5}
            placeholder={'AuthType=OAuth;\nUrl=https://contoso.crm.dynamics.com;\nTenantId=<tenant-guid>;\nClientId=<client-guid>;'}
            onChange={() => setMessage(null)}
            onDrop={event => { event.preventDefault(); setMessage('Paste the connection string to check it locally.') }}
            onPaste={event => {
              // Block pasted credentials before they enter the text area or its undo history.
              const input = event.currentTarget
              const candidate = input.value.slice(0, input.selectionStart) +
                event.clipboardData.getData('text/plain') + input.value.slice(input.selectionEnd)
              const parsed = parseDesktopConnection(candidate)
              if (!parsed.ok && parsed.sensitive) {
                event.preventDefault()
                input.value = ''
                setMessage(parsed.error)
              }
            }} />
          <p className="dp-privacy" id="dp-help"><ShieldCheckmark20Regular />
            Studio checks the string locally. Leave out passwords, client secrets and tokens.</p>
          {notice}
          <Button type="submit" appearance="primary">Review connection</Button>
        </fieldset>
      </form> : <form key="review" onSubmit={connect} autoComplete="off">
        <h1 id="desktop-title" ref={focusHeading} tabIndex={-1}>Review connection</h1>
        <p>{quick ? 'Check your sandbox URL. Studio finds the Microsoft directory automatically.' :
          'Verify the URL and IDs against your sandbox and approved Entra app registration.'} Microsoft sign-in opens in your browser.</p>
        <fieldset disabled={waiting}>
          <div className="dp-target">
            <Database20Regular />
            <div><strong>{review.origin}</strong>
              <p>{review.organizationId ? 'Organization ID ' + review.organizationId :
                'Studio will look up the organization ID during sign-in.'}</p>
            </div>
          </div>
          {!quick && <><label>Directory (tenant) ID
            <input required value={review.tenantId ?? ''} spellCheck={false} placeholder="Tenant GUID"
              onChange={e => { reset(); setReview({ ...review, tenantId: e.target.value.trim() }) }} />
          </label>
          <label>Application (client) ID
            <input required value={review.clientId ?? ''} spellCheck={false} placeholder="Public client GUID"
              onChange={e => { reset(); setReview({ ...review, clientId: e.target.value.trim() }) }} />
          </label></>}
          {reusable ? <CopySettings key={reusable} value={reusable} /> :
            <p>Find both IDs in Microsoft Entra under App registrations → your desktop app → Overview.</p>}
          <label className="dp-approve">
            <input type="checkbox" required checked={approved} onChange={e => setApproved(e.target.checked)} />
            I have permission to read plug-in traces in this sandbox.
          </label>
          <p>Studio verifies the sandbox through Microsoft discovery. Live diagnostic text stays masked.</p>
          {notice}
          <Button type="submit" appearance="primary">Sign in and connect</Button>
        </fieldset>
        {waiting && <div className="dp-pending" role="status">
          <Spinner size="tiny" />Waiting for Microsoft…
          <Button type="button" onClick={onCancel}>Cancel</Button>
        </div>}
      </form>}
    </section>
  </div>
}
