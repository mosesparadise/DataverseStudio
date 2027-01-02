import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import {
  ArrowLeft20Regular, Database20Regular, Globe20Regular, Link20Regular, Settings20Regular, ShieldCheckmark20Regular
} from '@fluentui/react-icons'
import { safeMessage } from './session.ts'
import { desktopRequestOptions, isDesktopGuid, sandboxOrigin } from './desktopConnection.ts'
import { ConnectionStringForm } from './ConnectionStringForm.tsx'
import './desktop.css'

function Microsoft() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path fill="#f25022" d="M0 0h7.5v7.5H0z"/><path fill="#7fba00" d="M8.5 0H16v7.5H8.5z"/>
    <path fill="#00a4ef" d="M0 8.5h7.5V16H0z"/><path fill="#ffb900" d="M8.5 8.5H16V16H8.5z"/>
  </svg>
}

export default function DesktopLogin({ illustration, refresh, message, switchDirectory }: {
  illustration: ReactNode, refresh: () => void, message: string | null, switchDirectory?: boolean
}) {
  const [choice, setScreen] = useState<'home' | 'settings' | 'string' | 'url' | 'directory'>(switchDirectory ? 'directory' : 'home')
  const [manual, setManual] = useState(false)
  const [error, setError] = useState(message)
  const [waiting, setWaiting] = useState(false)
  const [options, setOptions] = useState<{ accountSignIn: boolean, urlSignIn: boolean } | null>(null)
  const urlSignIn = options?.urlSignIn === true
  const screen = choice === 'directory' ? (urlSignIn ? 'url' : 'settings') : choice
  const [approved, setApproved] = useState(false)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    const request = new AbortController()
    fetch('/desktop/options', desktopRequestOptions({ signal: request.signal })).then(async response => {
      const result = response.ok ? await response.json() : null
      if (!request.signal.aborted) setOptions({
        accountSignIn: result?.accountSignIn === true, urlSignIn: result?.urlSignIn === true
      })
    }).catch(() => {
      if (!request.signal.aborted) setOptions({ accountSignIn: false, urlSignIn: false })
    })
    return () => request.abort()
  }, [])

  function navigate(next: typeof screen) {
    setApproved(false)
    setError(null)
    setScreen(next)
  }

  async function start(config: { mode: string } & Record<string, unknown>) {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setWaiting(true)
    setError(null)
    try {
      const response = await fetch('/desktop/start', desktopRequestOptions({
        method: 'POST',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(310_000)]),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config)
      }))
      if (request.signal.aborted) return
      if (response.status === 204 || response.status === 409) return refresh()
      const { code } = await response.json()
      if (config.mode === 'url' || config.mode === 'signIn') {
        switch (code) {
          case 'publisher_unavailable':
            return setError('This copy of Studio needs publisher setup. Ask for a configured copy or use Advanced sign-in.')
          case 'tenant_discovery_failed':
            return setError('Studio could not identify the Microsoft directory for this URL. Check the address and network, or use Advanced sign-in.')
          case 'authentication_required':
            return setError('Microsoft could not complete sign-in. Choose your work or school account. Your organization may need to approve Dataverse Studio.')
          case 'no_sandboxes':
            return setError('No enabled sandboxes were found for this account. Try another account or use an environment URL for guest access.')
          case 'discovery_failed':
            return setError('Studio could not list your sandboxes. Check your network and Microsoft consent, then try again.')
          case 'profile_denied':
            if (config.mode === 'signIn') return setError('The account changed during sign-in. Choose the same work or school account and try again.')
            return setError('No accessible sandbox matched this URL. Check the address, selected account and sandbox access.')
          default: return setError(safeMessage(code))
        }
      } else if (code === 'discovery_failed') {
        setError('No eligible sandboxes could be listed. Check your tenant ID, delegated consent and sandbox access.')
      } else if (code === 'authentication_required') {
        setError('Sign-in failed. Check the directory, app ID and localhost redirect in Entra.')
      } else if (code === 'profile_denied') {
        setError(config.mode === 'connectionString'
          ? 'No approved sandbox matched this URL and account. Check the tenant, URL and any organization ID in the string.'
          : 'Check the sandbox URL and organization ID, then try again.')
      } else {
        setError(safeMessage(code))
      }
    } catch {
      setError(request.signal.aborted ? 'Sign-in cancelled. You can close the Microsoft browser tab.' :
        'Studio could not finish connecting. Check your connection and try again.')
    } finally {
      setApproved(false)
      pending.current = null
      setWaiting(false)
    }
  }

  function checkUrlPaste(event: ClipboardEvent<HTMLInputElement>) {
    if (/[;?#@=\r\n]/.test(event.clipboardData.getData('text/plain').trim())) {
      event.preventDefault()
      event.currentTarget.value = ''
      setApproved(false)
      setError('Paste only the environment URL. For OAuth settings, choose Use a connection string.')
    }
  }

  function quickConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!approved || !urlSignIn || waiting) return
    const input = event.currentTarget.elements.namedItem('environment') as HTMLInputElement
    const origin = sandboxOrigin(input.value)
    if (!origin) {
      input.value = ''
      input.focus()
      setApproved(false)
      return setError('Enter just the HTTPS environment URL, for example https://contoso.crm4.dynamics.com.')
    }
    input.value = origin
    void start({ mode: 'url', approved: true, origin })
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!approved || waiting) return
    setApproved(false)
    const inputs = new FormData(event.currentTarget)
    const read = (key: string) => String(inputs.get(key) ?? '').trim()
    const tenantId = read('tenant'), clientId = read('client'), organizationId = read('org')
    if (!isDesktopGuid(tenantId) || !isDesktopGuid(clientId) || (manual && !isDesktopGuid(organizationId))) {
      return setError('Enter each ID as a nonzero GUID, including hyphens.')
    }
    const origin = manual ? sandboxOrigin(read('origin')) : null
    if (manual && !origin) return setError('Enter only the HTTPS organization URL for your sandbox.')
    void start({
      mode: manual ? 'manual' : 'discover', tenantId, clientId, approved: true,
      ...(origin ? { origin, organizationId } : {})
    })
  }

  const notice = error && <div role="alert" className="ds-notice">{error}</div>
  if (choice === 'directory' && !options) return <div className="ds-landing"><Spinner label="Checking sign-in options" /></div>
  if (screen === 'string') return <ConnectionStringForm
    onBack={() => navigate('home')}
    urlSignIn={urlSignIn}
    onChange={() => setError(null)}
    onConnect={config => void start(config)}
    onCancel={() => pending.current?.abort()}
    waiting={waiting} error={error}
  />
  if (screen === 'url') return <div className="ds-landing">
    <section className="dp-settings" aria-labelledby="desktop-title">
      <Button appearance="subtle" disabled={waiting} icon={<ArrowLeft20Regular />}
        onClick={() => navigate('home')}>Back</Button>
      <h1 id="desktop-title">Use an environment URL</h1>
      <form className="dp-quick" onSubmit={quickConnect} autoComplete="off">
        <p>{choice === 'directory' ? 'You’ve signed out of Studio. Enter a sandbox URL in the other directory, including one where you’re a guest.' :
          'Use a sandbox URL to sign in to a specific directory, including one where you’re a guest.'}</p>
        <label htmlFor="dp-environment">Environment URL</label>
        <input id="dp-environment" name="environment" autoFocus required disabled={waiting} inputMode="url"
          autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="https://contoso.crm4.dynamics.com"
          onChange={() => { setError(null); setApproved(false) }}
          onDrop={event => event.preventDefault()}
          onPaste={checkUrlPaste} />
        <label className="dp-approve">
          <input type="checkbox" required checked={approved} disabled={waiting}
            onChange={event => setApproved(event.target.checked)} />
          I have permission to read plug-in traces in this sandbox.
        </label>
        {notice}
        <Button type="submit" appearance="primary" disabled={waiting}>
          <span className="dp-icon"><Microsoft /></span>Sign in with Microsoft
        </Button>
        {waiting && <div className="dp-pending" role="status">
          <Spinner size="tiny" />Connecting to your sandbox…
          <Button type="button" onClick={() => pending.current?.abort()}>Cancel</Button>
        </div>}
      </form>
    </section>
  </div>

  if (screen === 'home') return <div className="ds-landing">
    <section className="ds-welcome" aria-labelledby="desktop-title">
      <div className="ds-copy">
        <div className="ds-kicker">Trace Explorer</div>
        <h1 id="desktop-title">Connect to Dataverse</h1>
        <p>Sign in with your work or school account, then choose a sandbox to explore its plug-in traces.</p>
        {notice}
        <div className="dp-actions">
          {options === null ? <Spinner size="tiny" label="Checking sign-in options" /> : options.accountSignIn ?
            <Button appearance="primary" disabled={waiting} onClick={() => void start({ mode: 'signIn', approved: true })}>
              <span className="dp-icon"><Microsoft /></span>Sign in with Microsoft
            </Button> :
            <div className="dp-setup" role="status">Microsoft sign-in needs a copy configured by the Studio publisher.
              You can use your own registration under Advanced sign-in or try the sample environments.</div>}
          {waiting && <div className="dp-pending" role="status">
            <Spinner size="tiny" />Waiting for Microsoft and checking sandbox access…
            <Button type="button" onClick={() => pending.current?.abort()}>Cancel</Button>
          </div>}
          <Button icon={<Database20Regular />} disabled={waiting} onClick={() => void start({ mode: 'sample' })}>
            Explore sample data
          </Button>
        </div>
        <div className="dp-alternatives">
          {urlSignIn && <Button appearance="transparent" icon={<Globe20Regular />} disabled={waiting}
            onClick={() => navigate('url')}>Use an environment URL</Button>}
          <Button appearance="transparent" icon={<Link20Regular />} disabled={waiting}
            onClick={() => navigate('string')}>Use a connection string</Button>
          <Button appearance="transparent" icon={<Settings20Regular />} disabled={waiting} onClick={() => navigate('settings')}>
            Advanced sign-in
          </Button>
        </div>
        <p className="dp-hint"><ShieldCheckmark20Regular />Sample data works offline. Live trace text is masked.</p>
      </div>
      <div className="ds-art">{illustration}</div>
    </section>
  </div>

  return <div className="ds-landing">
    <section className="dp-settings" aria-labelledby="desktop-title">
      <Button appearance="subtle" disabled={waiting} icon={<ArrowLeft20Regular />}
        onClick={() => navigate('home')}>Back</Button>
      <h1 id="desktop-title">Advanced sign-in</h1>
      <p>{choice === 'directory' ? 'You’ve signed out of Studio. Enter the other directory’s tenant ID and an authorized desktop application ID.' :
        "Use your organization's Entra desktop registration."} Microsoft opens in your default browser.</p>
      <form onSubmit={connect} autoComplete="off">
        <fieldset disabled={waiting} onChange={event => {
          if (event.target.name !== 'approved') {
            setApproved(false)
            setError(null)
          }
        }}>
          <label>Directory (tenant) ID<input name="tenant" autoFocus={choice === 'directory'} required spellCheck={false} placeholder="Tenant GUID" /></label>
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
              <input name="origin" type="url" required spellCheck={false} placeholder="https://yourorg.crm4.dynamics.com"
                onDrop={event => event.preventDefault()}
                onPaste={checkUrlPaste} />
            </label>
            <label>Dataverse organization ID
              <input name="org" required spellCheck={false} placeholder="Organization GUID, not the environment ID" />
            </label>
          </>}
          <label className="dp-approve" key={String(manual)}>
            <input name="approved" required type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} />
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
