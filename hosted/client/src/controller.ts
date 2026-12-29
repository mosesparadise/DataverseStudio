import { parseSession, safeMessage, validContinuation } from './session.ts'
import type { Profile, StudioProps } from './types.ts'
import { Workspace } from './workspace.ts'

type Snapshot = Omit<StudioProps, 'connect' | 'disconnect' | 'refresh'>
type Browser = {
  render: (snapshot: Snapshot) => void
  invalidate: () => void
  navigate: () => void
  request: typeof fetch
}
const privateRequest: RequestInit = {
  credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
}

export class StudioController {
  readonly workspace = new Workspace()
  private browser: Browser
  private current: ReturnType<typeof parseSession> | null = null
  private expiry: ReturnType<typeof setTimeout> | undefined

  constructor(browser: Browser) {
    this.browser = browser
  }

  private show(state: Snapshot['state'], message: string | null = null, target: Profile | null = null) {
    this.browser.render({ state, session: this.current?.session ?? null, target, message })
  }

  private clear() {
    clearTimeout(this.expiry)
    this.current = null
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

  // Check that the shared cookie still denotes this tab's generation. Never
  // adopt another account implicitly while restoring a previously active tab.
  async check() {
    const before = this.current
    if (!before) return
    const signal = this.workspace.signal
    try {
      const response = await this.browser.request('/api/v1/session', {
        ...privateRequest, headers: { 'X-Studio-Generation': before.session.generation },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      })
      if (signal.aborted) return
      if (response.status !== 200) throw new Error()
      const { session } = parseSession(await response.json(), response.headers.get('X-CSRF-Token'))
      if (signal.aborted) return
      if (session.generation !== before.session.generation ||
        session.activeScope?.organizationId !== before.session.activeScope?.organizationId ||
        session.activeScope?.profileKey !== before.session.activeScope?.profileKey ||
        session.activeScope?.accountLabel !== before.session.activeScope?.accountLabel ||
        session.capabilities.inspectMaskedText !== before.session.capabilities.inspectMaskedText) this.revoke()
    } catch {
      if (!signal.aborted) this.revoke()
    }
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
      if (response.status !== 200) throw new Error()
      const next = parseSession(await response.json(), response.headers.get('X-CSRF-Token'))
      if (signal.aborted) return
      this.current = next
      const { session } = next
      this.workspace.reset(session.activeScope ? session.generation : null)
      this.expiry = setTimeout(() => {
        this.revoke('Your Studio session expired. Refresh to sign in again.')
        this.browser.invalidate()
      }, Math.max(0, Date.parse(session.expiresAt) - Date.now()))
      this.show(session.activeScope ? 'connected' : 'disconnected', message)
    } catch {
      if (!signal.aborted) this.show('error', safeMessage('service_unavailable'))
    }
  }

  async change(target: Profile | null) {
    const current = this.current
    if (!current || (target && !current.session.profiles.includes(target))) return
    this.clear()
    this.browser.invalidate()
    this.show('connecting', null, target)
    const signal = this.workspace.signal
    try {
      const response = await this.browser.request(target ? '/api/v1/connections' : '/api/v1/disconnect', {
        ...privateRequest, method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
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
      if (!target && response.status === 204) return this.show('anonymous')
      if ([401, 409].includes(response.status)) return this.revoke()
      const body = await response.json()
      if (signal.aborted) return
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
