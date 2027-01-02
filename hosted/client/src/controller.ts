import { parseView, type ViewCommand } from './views.ts'
export type { ViewCommand } from './views.ts'
import { parseSession, safeMessage, validContinuation } from './session.ts'
import type { Profile, StudioProps } from './types.ts'
import { Workspace, type Investigation } from './workspace.ts'

export type ReadFault = { status: number, retryAfterSeconds?: number }
export type DestinationCommand = { action: 'list' | 'forget' } |
  { action: 'favourite' | 'unfavourite' | 'removeRecent', profileKey: string }
export type Destinations = { favourites: string[], recents: string[] }
export type Search =
  | { kind: 'correlationId' | 'requestId' | 'traceLogId', id: string }
  | { kind: 'createdOn', from: string, to: string, predicates?: {
    classPrefix?: string, message?: string, primaryTable?: string, mode?: 'synchronous' | 'asynchronous',
    stepId?: string, minDepth?: number, maxDepth?: number, minDurationMs?: number, exceptionPresence?: 'present' | 'absent'
  } }

export type SearchTemplate = Search | {
  kind: 'createdOn', minutes: 15 | 60 | 360 | 1440, predicates?: Extract<Search, { kind: 'createdOn' }>['predicates']
}

export type TraceRequest =
  | { operation: 'resolve', body: import('./links.ts').TraceTarget }
  | { operation: 'searches', body: Search }
  | { operation: 'investigations', body: { searchRef: string, hitId: string } }
  | { operation: 'pages', view: 'search' | 'correlation', revision: number, readRef: string, body: { cursor: string } }
  | { operation: 'details', body: {
    investigationRef: string, traceLogId: string, field: 'messageBlock' | 'exceptionDetails'
  } }

// Treat requests from future UI components as untrusted. No URL or projection override.
function traceView(request: TraceRequest) {
  switch (request.operation) {
    case 'resolve':
    case 'searches': return 'search'
    case 'investigations': return 'correlation'
    case 'pages': return request.view === 'search' || request.view === 'correlation' ? request.view : null
    case 'details': {
      const { field, investigationRef, traceLogId } = request.body
      return Object.keys(request.body).length === 3 && typeof investigationRef === 'string' &&
        typeof traceLogId === 'string' && (field === 'messageBlock' || field === 'exceptionDetails') ? 'detail' : null
    }
    default: return null
  }
}

type Snapshot = Omit<StudioProps, 'connect' | 'disconnect' | 'refresh'>
type Browser = {
  render: (snapshot: Snapshot) => void
  invalidate: (generation?: string) => void
  navigate: () => void
  request: typeof fetch
  desktop?: boolean
}
const privateRequest: RequestInit = {
  credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
}

function features(response: Response) {
  return new Set((response.headers.get('X-Studio-Features') ?? '').split(',').map(f => f.trim()).filter(Boolean))
}

export class StudioController {
  private features = new Set<string>()
  readonly workspace = new Workspace()
  readsDisabled = false
  retryAt = 0
  private browser: Browser
  private current: ReturnType<typeof parseSession> | null = null
  private checking: Promise<void> | undefined
  private expiry: ReturnType<typeof setTimeout> | undefined
  private revisions = { search: 0, correlation: 0, detail: 0 }

  constructor(browser: Browser) {
    this.browser = browser
  }

  private show(state: Snapshot['state'], message: string | null = null, target: Profile | null = null) {
    this.browser.render({ state, session: this.current?.session ?? null, target, message })
  }

  private clear() {
    clearTimeout(this.expiry)
    this.checking = undefined
    this.current = null
    this.features.clear()
    this.readsDisabled = false
    this.retryAt = 0
    this.revisions = { search: 0, correlation: 0, detail: 0 }
    this.workspace.reset()
  }

  suspend() {
    this.clear()
    this.show('loading')
  }

  revoke(message = safeMessage('stale_generation')) {
    this.clear()
    this.show('revoked', message)
  }

  invalidateGeneration(generation: string) {
    if (this.current?.session.generation === generation) this.revoke()
  }

  private accessLost(code: string) {
    const generation = this.current?.session.generation
    this.revoke(safeMessage(code))
    if (generation) this.browser.invalidate(generation)
  }

  private denyDetail() {
    this.workspace.clearDetail()
    if (!this.current?.session.capabilities.inspectMaskedText) return
    const { session } = this.current
    this.current.session = { ...session, capabilities: { ...session.capabilities, inspectMaskedText: false } }
    this.show('connected', 'Masked text is unavailable for this account. You can still review trace summaries.')
  }

  // Check that the shared cookie still denotes this tab's generation. Never
  // adopt another account implicitly while restoring a previously active tab.
  check(trigger: 'foreground' | 'periodic' = 'foreground'): Promise<void> {
    if (!this.current || (trigger === 'periodic' && !this.revisions.search)) return Promise.resolve()
    if (this.checking) return this.checking
    const pending = this.verify(this.current).finally(() => {
      if (this.checking === pending) this.checking = undefined
    })
    this.checking = pending
    return pending
  }

  private async verify(before: ReturnType<typeof parseSession>) {
    const signal = this.workspace.signal
    try {
      const response = await this.browser.request('/api/v1/session', {
        ...privateRequest, headers: { 'X-Studio-Generation': before.session.generation },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      })
      if (signal.aborted) return
      if (!this.readsDisabled && response.headers.get('X-Studio-Trace-Reads') === 'disabled')
        return this.accessLost('trace_reads_disabled')
      if (response.status === 401) return this.accessLost('authentication_required')
      if (response.status === 403) return this.accessLost('trace_access_revoked')
      if (response.status !== 200) throw new Error()
      const { session } = parseSession(await response.json(), response.headers.get('X-CSRF-Token'))
      if (signal.aborted) return
      const enabled = features(response)
      if ([...this.features].some(name => !enabled.has(name))) return this.accessLost('stale_generation')
      if (session.generation !== before.session.generation ||
        session.activeScope?.organizationId !== before.session.activeScope?.organizationId ||
        session.activeScope?.profileKey !== before.session.activeScope?.profileKey ||
        session.activeScope?.accountLabel !== before.session.activeScope?.accountLabel) return this.accessLost('stale_generation')
      // Only a fresh session read can grant access. A foreground check can reduce it.
      if (!session.capabilities.inspectMaskedText) this.denyDetail()
    } catch {
      if (!signal.aborted) this.accessLost('service_unavailable')
    }
  }

  hasFeature(name: string) {
    return !!this.current?.session.activeScope && !this.readsDisabled && this.features.has(name)
  }

  // The desktop picker also works before the first connection. Accept only
  // keys from this generation's directory, never labels or hosts from history.
  async manageDestinations(command: DestinationCommand, generation: string): Promise<Destinations | null> {
    const current = this.current
    const unavailable = new Error('Environment preferences are unavailable.')
    if (!this.browser.desktop || !current || generation !== current.session.generation) throw unavailable
    const profiles = new Set(current.session.profiles.map(p => p.profileKey))
    const { action } = command
    if (action === 'list' || action === 'forget') {
      if ('profileKey' in command) throw unavailable
    } else if (!['favourite', 'unfavourite', 'removeRecent'].includes(action) ||
        !('profileKey' in command) || !profiles.has(command.profileKey)) throw unavailable
    const signal = this.workspace.signal
    const response = await this.browser.request('/api/v1/destinations', {
      ...privateRequest, method: 'POST', mode: 'same-origin',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: {
        'Content-Type': 'application/json', 'X-CSRF-Token': current.csrf,
        'X-Studio-Generation': generation
      },
      body: JSON.stringify('profileKey' in command ? { action, profileKey: command.profileKey } : { action })
    }).catch(() => null)
    const body = response?.status === 200 ? await response.json().catch(() => null) : null
    if (signal.aborted || this.current !== current || !response) throw unavailable
    if (action === 'forget' && response.status === 204) {
      this.clear()
      this.browser.invalidate()
      this.show('anonymous')
      return null
    }
    if ([401, 403, 409].includes(response.status) || (response.status === 200 && body?.generation !== generation)) {
      this.accessLost('stale_generation')
      throw unavailable
    }
    const valid = (keys: unknown, limit: number): keys is string[] =>
      Array.isArray(keys) && keys.length <= limit && new Set(keys).size === keys.length &&
      keys.every(key => profiles.has(key))
    if (response.status !== 200 || action === 'forget' ||
        !valid(body.favourites, profiles.size) || !valid(body.recents, 5)) throw unavailable
    return { favourites: body.favourites, recents: body.recents }
  }

  async manageViews(command: ViewCommand) {
    const current = this.current
    const unavailable = new Error('Saved views are unavailable. Refresh to check access.')
    if (!current || !this.hasFeature('views') || this.retryAt > Date.now()) throw unavailable
    const signal = this.workspace.signal
    const response = await this.browser.request('/api/v1/views', {
      ...privateRequest, method: 'POST', mode: 'same-origin',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: {
        'Content-Type': 'application/json', 'X-CSRF-Token': current.csrf,
        'X-Studio-Generation': current.session.generation
      },
      body: JSON.stringify(command)
    }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (signal.aborted || this.current !== current || !response) throw unavailable
    if (response.status === 200) {
      try { return parseView(command.action, body) } catch { throw unavailable }
    }
    if (response.status === 404) throw new Error('View unavailable or expired. Reopen Saved views to refresh.')
    if (response.status === 400) throw new Error('Check the name, time range and criteria.')
    if (response.status === 409 && body?.code === 'view_conflict')
      throw new Error('Use a unique name. Each environment holds up to 20 views per account.')
    if (response.status === 401 || response.status === 403 || response.status === 409)
      this.accessLost('stale_generation')
    throw unavailable
  }

  // Keep reads in the active workspace. The consumer still validates its projection
  // before use. Never forward a service fault body or a transport exception to the UI.
  async postTrace(request: TraceRequest, apply: (body: unknown, data: Investigation) => void,
                  fail?: (fault: ReadFault) => void) {
    const current = this.current
    if (request.operation === 'resolve' && !this.hasFeature('links')) return
    const view = traceView(request)
    if (!view || this.readsDisabled || !current?.session.activeScope || !current.session.capabilities.investigate) return
    if (request.operation === 'details') {
      if (!current.session.capabilities.inspectMaskedText) return this.denyDetail()
      this.workspace.clearDetail()
    }
    const delay = Math.ceil((this.retryAt - Date.now()) / 1000)
    if (delay > 0) return fail?.({ status: 429, retryAfterSeconds: delay })
    const revision = request.operation === 'pages' ? request.revision : ++this.revisions[view]
    if (revision < 1 || revision !== this.revisions[view]) return

    await this.workspace.run(view, async (signal, generation) => {
      if (current.session.generation !== generation) return { status: 409 }
      let status = 0
      try {
        const response = await this.browser.request('/api/v1/' + request.operation, {
          ...privateRequest, method: 'POST', mode: 'same-origin',
          signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
          headers: {
            'Content-Type': 'application/json', 'X-CSRF-Token': current.csrf,
            'X-Studio-Generation': generation, 'X-Request-Revision': String(revision)
          },
          body: JSON.stringify(request.body)
        })
        status = response.status
        if (response.headers.get('X-Studio-Trace-Reads') === 'disabled') return { status, disabled: true }
        if (signal.aborted || status === 401 || (status === 403 && view !== 'detail')) return { status }
        if (status === 429) {
          const header = Number(response.headers.get('Retry-After'))
          const fault = await response.json().catch(() => null)
          const seconds = Math.max(1, ...[header, fault?.retryAfterSeconds].filter(Number.isSafeInteger))
          return { status, retryAfterSeconds: Math.min(2147483647, seconds) }
        }
        const body = await response.json()
        if (status === 200 && typeof body?.generation !== 'string') return { status: 502 }
        return { status, body }
      } catch {
        // An interrupted success body can be recovered via the last acknowledged cursor.
        return { status: status === 200 ? 502 : status }
      }
    }, ({ status, body, retryAfterSeconds, disabled }, data) => {
      if (disabled) return this.accessLost('trace_reads_disabled')
      if (status === 401) return this.accessLost('authentication_required')
      if (status === 403 && request.operation === 'details' && body?.code === 'capability_denied')
        return this.denyDetail()
      if (status === 403) return this.accessLost('trace_access_revoked')
      if (status === 409 && (body?.code === 'stale_revision' || body?.code === 'stale_read')) {
        void this.check()
        return fail?.({ status })
      }
      if (status === 409 || (status === 200 && body?.generation !== current.session.generation))
        return this.accessLost('stale_generation')
      if (status === 429 && retryAfterSeconds)
        this.retryAt = Math.max(this.retryAt, Date.now() + retryAfterSeconds * 1000)
      if (status !== 200) return fail ? fail({ status, retryAfterSeconds }) :
        this.show('connected', safeMessage('service_unavailable'))
      if (body.requestRevision !== revision) return fail?.({ status: 409 })
      if (request.operation === 'details') {
        if (!current.session.capabilities.inspectMaskedText || body.investigationRef !== request.body.investigationRef ||
          body.traceLogId !== request.body.traceLogId || body.field !== request.body.field) return fail?.({ status: 409 })
      } else {
        if (body.readKind !== (view === 'search' ? 'search' : 'investigation')) return fail?.({ status: 409 })
        if (request.operation === 'pages' && body.readRef !== request.readRef) return fail?.({ status: 409 })
      }
      apply(body, data)
    })
  }

  async refresh(message: string | null = null) {
    this.suspend()
    const signal = this.workspace.signal
    try {
      const response = await this.browser.request('/api/v1/session', {
        ...privateRequest, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      })
      if (signal.aborted) return
      if (response.status === 401) return this.show('anonymous', message)
      if (response.status === 403) return this.accessLost('trace_access_revoked')
      if (response.status !== 200) throw new Error()
      const next = parseSession(await response.json(), response.headers.get('X-CSRF-Token'))
      if (signal.aborted) return
      this.current = next
      this.features = features(response)
      this.readsDisabled = response.headers.get('X-Studio-Trace-Reads') === 'disabled'
      const { session } = next
      this.workspace.reset(session.activeScope ? session.generation : null)
      this.expiry = setTimeout(() => {
        this.revoke('Your Studio session expired. Refresh to sign in again.')
        this.browser.invalidate(session.generation)
      }, Math.max(0, Date.parse(session.expiresAt) - Date.now()))
      this.show(session.activeScope ? 'connected' : 'disconnected', message)
    } catch {
      if (!signal.aborted) this.show('error', safeMessage('service_unavailable'))
    }
  }

  async change(target: Profile | null, intent?: 'switchDirectory') {
    const current = this.current
    if (!current || (target && !current.session.profiles.includes(target))) return
    this.clear()
    this.browser.invalidate()
    this.show('connecting', null, target)
    const signal = this.workspace.signal
    try {
      const response = await this.browser.request(target ? '/api/v1/connections' : '/api/v1/disconnect', {
        ...privateRequest, method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.browser.desktop && target ? 310_000 : 20_000)]),
        headers: {
          'X-CSRF-Token': current.csrf,
          'X-Studio-Generation': current.session.generation,
          ...(target ? { 'Content-Type': 'application/json' } : {})
        },
        body: target ? JSON.stringify({ profileKey: target.profileKey }) : undefined
      })
      // A tab opened or refreshed during this POST may have loaded the previous
      // generation after the initial invalidation. Close that window on acknowledgment.
      if (response.status === 202 || response.status === 204) this.browser.invalidate()
      if (signal.aborted) return
      if (this.browser.desktop && target && response.status === 204) return this.refresh()
      if (this.browser.desktop && !target && response.status === 204 && intent === 'switchDirectory')
        return this.browser.render({ state: 'anonymous', message: null, session: null, target: null, switchDirectory: true })
      if (!target && response.status === 204) return this.show('anonymous')
      if ([401, 409].includes(response.status)) return this.revoke()
      const body = await response.json()
      if (signal.aborted) return
      if (this.browser.desktop && target && response.status === 403 && body?.code === 'sandbox_trace_denied') {
        return this.refresh('You do not have permission to read plug-in traces in that sandbox. Choose another environment or ask your administrator for access.')
      }
      if (target && response.status === 202 && validContinuation(body)) {
        this.show('verifying', null, target)
        this.browser.navigate()
        return
      }
      this.show('error', safeMessage(body?.code))
    } catch {
      if (!signal.aborted) this.show('error', target ? safeMessage('service_unavailable')
        : 'Sign-out could not be confirmed. Refresh to check the current session.')
    }
  }
}
