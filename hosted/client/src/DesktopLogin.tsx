import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { ArrowLeft20Regular, Database20Regular, ShieldCheckmark20Regular } from '@fluentui/react-icons'
import { safeMessage } from './session.ts'
import './desktop.css'

const guid = (value: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  && !/^0{8}-(0{4}-){3}0{12}$/.test(value)

function Microsoft() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path fill="#f25022" d="M0 0h7.5v7.5H0z"/><path fill="#7fba00" d="M8.5 0H16v7.5H8.5z"/>
    <path fill="#00a4ef" d="M0 8.5h7.5V16H0z"/><path fill="#ffb900" d="M8.5 8.5H16V16H8.5z"/>
  </svg>
}

export default function DesktopLogin({ illustration, refresh, message }: {
  illustration: ReactNode, refresh: () => void, message: string | null
}) {
  const [settings, setSettings] = useState(false)
  const [manual, setManual] = useState(false)
  const [error, setError] = useState(message)
  const [waiting, setWaiting] = useState(false)
  const pending = useRef<AbortController | null>(null)

  async function start(config: { mode: string } & Record<string, unknown>) {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setWaiting(true)
    setError(null)
    try {
      const response = await fetch('/desktop/start', {
        method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(310_000)]),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config)
      })
      if (request.signal.aborted) return
      if (response.status === 204 || response.status === 409) return refresh()
      const { code } = await response.json()
      setError(code === 'discovery_failed'
        ? 'No eligible sandboxes could be listed. Check your tenant ID, delegated consent and sandbox access.'
        : code === 'authentication_required'
          ? 'Sign-in failed. Check the directory, app ID and localhost redirect in Entra.'
          : code === 'profile_denied'
            ? 'Check the sandbox URL and organization ID, then try again.'
            : safeMessage(code))
    } catch {
      setError(request.signal.aborted ? 'Sign-in cancelled. You can close the Microsoft browser tab.' :
        'Studio could not finish connecting. Check your connection and try again.')
    } finally {
      pending.current = null
      setWaiting(false)
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const inputs = new FormData(event.currentTarget)
    const read = (key: string) => String(inputs.get(key) ?? '').trim()
    const tenantId = read('tenant'), clientId = read('client'), organizationId = read('org')
    if (!guid(tenantId) || !guid(clientId) || (manual && !guid(organizationId))) {
      return setError('Enter each ID as a nonzero GUID, including hyphens.')
    }
    void start({
      mode: manual ? 'manual' : 'discover', tenantId, clientId, approved: inputs.has('approved'),
      ...(manual ? { origin: read('origin'), organizationId } : {})
    })
  }

  const notice = error && <div role="alert" className="ds-notice">{error}</div>
  if (!settings) return <div className="ds-landing">
    <section className="ds-welcome" aria-labelledby="desktop-title">
      <div className="ds-copy">
        <div className="ds-kicker">Trace Explorer</div>
        <h1 id="desktop-title">Connect to Dataverse</h1>
        <p>Follow plug-in executions across requests, inspect exceptions and compare timings.</p>
        {notice}
        <div className="dp-actions">
          <Button appearance="primary" disabled={waiting} onClick={() => { setError(null); setSettings(true) }}>
            <span className="dp-icon"><Microsoft /></span>Sign in with Microsoft
          </Button>
          <Button icon={<Database20Regular />} disabled={waiting} onClick={() => void start({ mode: 'sample' })}>
            Explore sample data
          </Button>
        </div>
        <p className="dp-hint"><ShieldCheckmark20Regular />Sample data works offline without an account.</p>
      </div>
      <div className="ds-art">{illustration}</div>
    </section>
  </div>

  return <div className="ds-landing">
    <section className="dp-settings" aria-labelledby="desktop-title">
      <Button appearance="subtle" disabled={waiting} icon={<ArrowLeft20Regular />}
        onClick={() => { setError(null); setSettings(false) }}>Back</Button>
      <h1 id="desktop-title">Microsoft sign-in</h1>
      <p>Use your organization's Entra desktop registration. Microsoft opens in your default browser.</p>
      <form onSubmit={connect} autoComplete="off">
        <fieldset disabled={waiting}>
          <label>Directory (tenant) ID<input name="tenant" required spellCheck={false} placeholder="Tenant GUID" /></label>
          <label>Application (client) ID<input name="client" required spellCheck={false} placeholder="Public client GUID" /></label>
          <label>Environment
            <select value={manual ? 'manual' : 'discover'} onChange={e => {
              setManual(e.target.value === 'manual')
              setError(null)
            }}>
              <option value="discover">Discover my sandboxes</option>
              <option value="manual">Enter a sandbox URL</option>
            </select>
          </label>
          {manual && <>
            <label>Dataverse organization URL
              <input name="origin" type="url" required spellCheck={false} placeholder="https://yourorg.crm4.dynamics.com" />
            </label>
            <label>Dataverse organization ID
              <input name="org" required spellCheck={false} placeholder="Organization GUID, not the environment ID" />
            </label>
          </>}
          <label className="dp-approve" key={String(manual)}>
            <input name="approved" required type="checkbox" />
            {manual ? 'I have verified that this is a sandbox and have permission to read its plug-in traces.' :
              'I will connect only to sandboxes approved for read-only trace investigation.'}
          </label>
          <p>Both options verify sandbox access through Microsoft discovery. Live diagnostic text is masked. No client secret is needed.</p>
          {notice}
          <Button type="submit" disabled={waiting} appearance="primary">
            {manual ? 'Sign in and connect' : 'Sign in and discover'}
          </Button>
        </fieldset>
        {waiting && <div className="dp-pending" role="status">
          <Spinner size="tiny" />Waiting for Microsoft…
          <Button onClick={() => pending.current?.abort()} type="button">Cancel</Button>
        </div>}
      </form>
    </section>
  </div>
}
