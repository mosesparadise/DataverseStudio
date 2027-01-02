import { lazy, Suspense, useState, type MouseEvent } from 'react'
import { Button, FluentProvider, Input, Select, Spinner, webLightTheme } from '@fluentui/react-components'
import {
  ArrowClockwise20Regular, ArrowRight20Regular, Building20Regular, CheckmarkCircle20Regular,
  Database20Regular, Database24Regular, Dismiss20Regular, LockClosed20Regular,
  Person20Regular, PersonSwap20Regular, PlugDisconnected20Regular, Pulse20Regular,
  Search20Regular, ShieldCheckmark20Regular, SignOut20Regular, Warning20Regular,
} from '@fluentui/react-icons'
import type { ActiveScope, Profile, Session, StudioProps } from './types'
import type { StudioController } from './controller.ts'
import './studio.css'
import type { Bookmark } from './Bookmarks.tsx'
import { Explorer } from './Explorer.tsx'

const DesktopLogin = import.meta.env.MODE === 'desktop' ? lazy(() => import('./DesktopLogin')) : null
const DesktopPicker = import.meta.env.MODE === 'desktop' ? lazy(() => import('./DesktopPicker')) : null

const theme = {
  ...webLightTheme,
  fontFamilyBase: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif',
  colorBrandBackground: '#087f70',
  colorBrandBackgroundHover: '#066a5d',
  colorBrandBackgroundPressed: '#05594e',
  colorBrandForeground1: '#087568',
  colorCompoundBrandStroke: '#087f70',
  colorCompoundBrandStrokeHover: '#066a5d',
  colorCompoundBrandStrokePressed: '#05594e',
  borderRadiusMedium: '6px',
}

const settingNames = { off: 'Off', exceptions: 'Exceptions only', all: 'All', unknown: 'Unknown' }
const types = ['All environments', 'Sandbox', 'Development', 'Production'] as const

function Brand() {
  return (
    <div className="ds-brand">
      <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path d="m18 4 12 7-12 7-12-7 12-7Z" fill="currentColor" />
        <path d="m6 16 12 7 12-7v5l-12 7-12-7v-5Z" fill="currentColor" opacity=".75" />
        <path d="m6 25 12 7 12-7" stroke="currentColor" strokeWidth="3" />
      </svg>
      <span>Dataverse <small>STUDIO</small></span>
    </div>
  )
}

// In-page navigation must not add a history entry or trigger a session refresh.
function jumpToSection(event: MouseEvent<HTMLAnchorElement>) {
  const section = document.getElementById(event.currentTarget.hash.slice(1))
  if (!section) return
  event.preventDefault()
  section.focus({ preventScroll: true })
  section.scrollIntoView({ block: 'start' })
}

function Sidebar({ active, exploring, navigate }: {
  active: boolean, exploring: boolean, navigate: (explore: boolean, target?: string) => void
}) {
  return (
    <aside className="ds-side">
      <Brand />
      {active ? <button className="ds-module" aria-current={exploring ? 'page' : undefined}
        onClick={() => navigate(true)}><Pulse20Regular />Trace Explorer</button> :
        <div className="ds-module"><Pulse20Regular /><span>Trace Explorer</span></div>}
      <nav aria-label="Workspace">
        <div className="ds-kicker">Workspace</div>
        <a href="#environments" onClick={e => { e.preventDefault(); navigate(false) }}
          aria-current={exploring ? undefined : 'page'}><Database20Regular />Environments</a>
        {active && <a href="#connection" onClick={e => {
          e.preventDefault()
          navigate(false, 'connection')
        }}><ShieldCheckmark20Regular />Active connection</a>}
      </nav>
      <div className="ds-side-note">
        <strong><ShieldCheckmark20Regular />Read-only access</strong>
        <p>Studio uses your Microsoft account permissions to read Dataverse.</p>
      </div>
    </aside>
  )
}

function EnvironmentType({ profile }: { profile: Profile }) {
  return <span className="ds-kind" data-kind={profile.environmentType}>{profile.environmentType}</span>
}

function Notice({ text }: { text: string }) {
  return <div role="alert" className="ds-notice"><Warning20Regular /><span>{text}</span></div>
}

// A schematic of the Studio layers and request paths. It carries no status or trace data.
function Layers() {
  return (
    <svg className="ds-illustration" viewBox="0 0 360 320" aria-hidden="true" fill="none">
      <defs>
        <pattern id="ds-grid" width="28" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8 14 0l14 8-14 8Z" stroke="#aed3cd" strokeWidth=".65" />
        </pattern>
        <linearGradient id="ds-face" x1="0" x2="1" y1="0" y2=".7">
          <stop stopColor="#5bcab5" /><stop offset="1" stopColor="#078474" />
        </linearGradient>
      </defs>
      <rect width="360" height="320" fill="url(#ds-grid)" opacity=".5" />
      <g stroke="#279884" strokeWidth="1.7" strokeLinejoin="round">
        <path d="m-15 72 83 48v45l61 35m50-50 98-56V60l56-32m-102 155 61 35v28l74 43M34 297l97-56v-40" />
        <g fill="#fbfffe">
          <circle cx="68" cy="120" r="5" /><circle cx="277" cy="60" r="5" />
          <circle cx="292" cy="218" r="5" /><circle cx="82" cy="269" r="5" />
        </g>
      </g>
      <path d="m180 166 91 52-91 52-91-52Z" fill="#41746d" opacity=".09" />
      {[196, 157, 118].map((y, i) => (
        <g key={y} transform={'translate(180 ' + y + ')'} strokeLinejoin="round">
          <path d="M-82 0v12l82 47 82-47V0L0 47Z" fill={i === 2 ? '#066c61' : '#98c9bd'} />
          <path d="M-82 0v12L0 59V47Z" fill={i === 2 ? '#0c9884' : '#c0e4dd'} />
          <path d="M0-47 82 0 0 47-82 0Z" fill={i === 2 ? 'url(#ds-face)' : '#fafffe'} />
        </g>
      ))}
      <path d="M145 118h17l7-10 6 19 11-24 6 15h23" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function Landing({ state, target, message, refresh, switchDirectory }: StudioProps) {
  const anonymous = state === 'anonymous'
  if (DesktopLogin && anonymous) return (
    <Suspense fallback={<Spinner label="Opening Studio" />}>
      <DesktopLogin illustration={<Layers />} message={message} refresh={refresh} switchDirectory={switchDirectory} />
    </Suspense>
  )
  const retry = state === 'revoked' || state === 'error'
  const title = {
    anonymous: 'Sign in to Dataverse Studio',
    loading: 'Loading your workspace',
    connecting: target ? 'Connecting to Dataverse' : 'Signing out of Studio',
    verifying: 'Verifying your connection',
    revoked: 'Session ended',
    error: 'Connection unavailable',
    disconnected: 'No active connection',
    connected: 'Verifying your connection',
  }[state]

  return (
    <div className="ds-landing">
      <section className="ds-welcome" aria-labelledby="welcome-heading">
        <div className="ds-copy">
          <div className="ds-kicker">Trace Explorer</div>
          <h1 id="welcome-heading">{title}</h1>
          {anonymous && <p>Use your work account to see the Dataverse environments you can access.</p>}
          {message && <Notice text={message} />}
          {target && (state === 'connecting' || state === 'verifying') && (
            <div className="ds-destination">
              <EnvironmentType profile={target} />
              <strong>{target.label}</strong>
              <span>{target.tenantLabel}{!DesktopLogin && ' · ' + target.profileKey}</span>
            </div>
          )}
          {anonymous ? (
            <a className="ds-login" href="/auth/login">
              <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true">
                <path fill="#f25022" d="M0 0h8v8H0z" /><path fill="#7fba00" d="M9 0h8v8H9z" />
                <path fill="#00a4ef" d="M0 9h8v8H0z" /><path fill="#ffb900" d="M9 9h8v8H9z" />
              </svg>
              Sign in with Microsoft
            </a>
          ) : retry ? (
            <Button appearance="primary" icon={<ArrowClockwise20Regular />} onClick={refresh}>Refresh</Button>
          ) : (
            <div className="ds-wait" role="status"><Spinner size="tiny" />{title}…</div>
          )}
          {DesktopLogin && target && state === 'connecting' && <>
            <p>Complete Microsoft sign-in in your browser if prompted.</p>
            <Button onClick={refresh}>Cancel connection</Button>
          </>}
        </div>
        <div className="ds-art"><Layers /></div>
      </section>
    </div>
  )
}

function ActiveConnection({ active, profile }: { active: ActiveScope, profile: Profile }) {
  const observed = active.settingObservedAt
  return (
    <section id="connection" tabIndex={-1} className="ds-current" aria-label="Active connection">
      <div className="ds-current-head">
        <span className="ds-glyph"><ShieldCheckmark20Regular /></span>
        <div><span className="ds-kicker">Active connection</span><h2>{profile.label}</h2></div>
        <EnvironmentType profile={profile} />
      </div>
      <dl className="ds-properties">
        <div><dt>Account</dt><dd>{active.accountLabel}</dd></div>
        <div><dt>{DesktopLogin && profile.profileKey.startsWith('org-') ? 'Environment host' : 'Tenant'}</dt><dd>{profile.tenantLabel}</dd></div>
        <div><dt>Organization ID</dt><dd className="ds-mono">{active.organizationId}</dd></div>
        <div>
          <dt>Plug-in tracing</dt><dd>{settingNames[active.loggingSetting]}</dd>
          {observed && <dd className="ds-secondary">Observed <time dateTime={observed}>{observed.slice(0, 19).replace('T', ' ')} UTC</time></dd>}
        </div>
        <div><dt>Historical coverage</dt><dd>Unknown</dd></div>
      </dl>
    </section>
  )
}

type PickerProps = { session: Session, connect: StudioProps['connect'] }

function Picker({ session: { profiles, activeScope }, connect }: PickerProps) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<typeof types[number]>('All environments')
  const [tenant, setTenant] = useState('')
  const tenants = Array.from(new Set(profiles.map(p => p.tenantLabel))).sort()
  const needle = search.trim().toLowerCase()
  const visible = profiles.filter(p =>
    (kind === types[0] || p.environmentType === kind) &&
    (!tenant || p.tenantLabel === tenant) &&
    [p.label, p.profileKey, p.tenantLabel, p.environmentType].some(v => v.toLowerCase().includes(needle)))

  return (
    <>
      <div className="ds-totals" role="group" aria-label="Filter by environment type">
        {types.map(type => (
          <button type="button" key={type} aria-pressed={kind === type} onClick={() => setKind(type)}>
            <strong>{type === types[0] ? profiles.length : profiles.filter(p => p.environmentType === type).length}</strong>
            {type}
          </button>
        ))}
      </div>
      <div className="ds-tools">
        <Input
          type="search" aria-label="Search environments" placeholder="Find an environment, tenant or alias…"
          value={search} onChange={(_, data) => setSearch(data.value)} contentBefore={<Search20Regular />}
          contentAfter={search ? <Button aria-label="Clear search" appearance="transparent" size="small"
            icon={<Dismiss20Regular />} onClick={() => setSearch('')} /> : undefined}
        />
        <Select aria-label="Filter by tenant" value={tenant} onChange={e => setTenant(e.target.value)}>
          <option value="">All tenants</option>
          {tenants.map(name => <option key={name} value={name}>{name}</option>)}
        </Select>
      </div>
      <div className="ds-match" role="status">
        {visible.length} {visible.length === 1 ? 'environment' : 'environments'}
      </div>
      <div className="ds-grid">
        {visible.map(profile => {
          const active = activeScope?.profileKey === profile.profileKey
          return (
            <article key={profile.profileKey} className={'ds-tile' + (active ? ' ds-selected' : '')}>
              <div className="ds-tile-head">
                <span className="ds-glyph" data-kind={profile.environmentType}><Database24Regular /></span>
                <EnvironmentType profile={profile} />
                {active && <span className="ds-connected"><CheckmarkCircle20Regular />Connected</span>}
              </div>
              <h2>{profile.label}</h2>
              <div className="ds-mono">{profile.profileKey}</div>
              <div className="ds-tenant"><Building20Regular />{profile.tenantLabel}</div>
              <Button
                appearance={active ? 'secondary' : 'primary'}
                icon={active ? <PersonSwap20Regular /> : <ArrowRight20Regular />}
                aria-label={(active ? 'Change account for ' : 'Connect to ') + profile.label}
                onClick={() => connect(profile)}
              >{active ? 'Change account' : 'Connect'}</Button>
            </article>
          )
        })}
      </div>
      {!visible.length && (
        <div className="ds-empty">
          <Database24Regular />
          <h2>{profiles.length ? 'No matching environments' : 'No environments assigned'}</h2>
          {profiles.length ? (
            <Button onClick={() => { setSearch(''); setKind(types[0]); setTenant('') }}>Clear filters</Button>
          ) : <p>Ask your environment owner to grant access to your work account.</p>}
        </div>
      )}
    </>
  )
}

export function Studio(props: StudioProps & { controller: StudioController, initialLink?: import('./links.ts').TraceTarget | null }) {
  // Studio is keyed by the session generation. Only same-session navigation
  // between Explorer and Environments retains the tab's private references.
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [launch, setLaunch] = useState(props.initialLink)
  const [exploring, setExploring] = useState(props.state === 'connected' && launch !== undefined)
  function navigate(explore: boolean, target = 'environments') {
    setLaunch(undefined)
    setExploring(explore)
    requestAnimationFrame(() => {
      const section = document.getElementById(target)
      section?.focus({ preventScroll: true })
      if (target === 'connection') section?.scrollIntoView()
      else window.scrollTo(0, 0)
    })
  }
  const { state, message, connect, disconnect, refresh } = props
  const session = state === 'connected' || state === 'disconnected' ? props.session : null
  const active = state === 'connected' ? session?.activeScope : null
  const current = session?.profiles.find(p => active?.profileKey === p.profileKey)
  const sample = session?.profiles[0]?.profileKey === 'sales-uat'
  const account = active?.accountLabel ?? session?.operatorLabel

  return (
    <FluentProvider theme={theme} className="ds-shell" data-state={state}>
      <a className="ds-skip" href="#environments" onClick={jumpToSection}>Skip to workspace</a>
      <Sidebar active={!!current} exploring={exploring} navigate={navigate} />
      <div className="ds-workspace">
        <header className="ds-top">
          <span className="ds-location">{exploring ? 'Trace Explorer' : 'Environments'}</span>
          {current && <div className="ds-summary"><Database20Regular /><strong>{current.label}</strong><EnvironmentType profile={current} /></div>}
          {account && <div className="ds-account"><Person20Regular /><div><small>Account</small><strong>{account}</strong></div></div>}
          {DesktopLogin && <span className="ds-kind" data-kind="Sandbox">
            {!session ? 'Desktop' : sample ? 'Sample data' : active ? 'Live sandbox' : 'Signed in'}
          </span>}
          <span className="ds-readonly"><LockClosed20Regular />Read only</span>
          {session && (
            <Button onClick={disconnect} icon={active ? <PlugDisconnected20Regular /> : <SignOut20Regular />}>
              {active ? 'Disconnect' : 'Sign out'}
            </Button>
          )}
        </header>
        <main id="environments" tabIndex={-1}>
          {launch !== undefined && !active && <p role="alert" className="ds-notice">
            Trace unavailable. Verify your account and environment, then open the link again.
          </p>}
          {session && active && exploring ?
            <Explorer environment={current?.label ?? active.profileKey} initialLink={launch} entries={bookmarks} update={setBookmarks}
              canInspect={session.capabilities.inspectMaskedText} controller={props.controller} active={active} environments={() => navigate(false)} /> :
            session ? (
            <div className={DesktopPicker ? 'ds-content dp-directory' : 'ds-content'}>
              <div className="ds-heading">
                <div><div className="ds-kicker">Workspace</div>
                  <h1>{DesktopPicker && !active ? 'Choose an environment' : 'Environments'}</h1></div>
                {(!DesktopPicker || active) &&
                  <Button icon={<ArrowClockwise20Regular />} onClick={refresh}>Refresh</Button>}
              </div>
              <p>{active
                ? DesktopPicker ? 'Changing environments or accounts clears the current investigation.'
                  : 'Changing environments or accounts clears the current investigation in all Studio tabs.'
                : DesktopPicker && sample
                  ? 'Connect to Sales UAT to investigate a stock allocation failure, or choose Service QA for an independent dataset.'
                  : DesktopPicker ? 'Choose an approved sandbox in your signed-in directory. Studio checks your trace access when you connect.'
                    : 'Choose an approved environment, then select your Microsoft account.'}</p>
              {message && <Notice text={message} />}
              {active && current ? (
                <ActiveConnection active={active} profile={current} />
              ) : !DesktopPicker && (
                <div className="ds-banner">
                  <span className="ds-glyph"><Database24Regular /></span>
                  <div><strong>No active connection</strong>
                    <p>Studio verifies your organization and trace access before connecting.</p>
                  </div>
                </div>
              )}
              {DesktopPicker ? <Suspense fallback={<Spinner label="Loading environments" />}>
                <DesktopPicker key={session.generation} session={session} connect={connect} sample={sample} controller={props.controller} />
              </Suspense> : <Picker key={session.generation} session={session} connect={connect} />}
            </div>
          ) : <Landing {...props} />}
        </main>
      </div>
    </FluentProvider>
  )
}
