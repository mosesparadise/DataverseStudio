import type { Profile, Session } from './types.ts'

const handle = (value: unknown) => typeof value === 'string' && /^[\w-]{16,256}$/.test(value)
const label = (value: unknown, length = 320) =>
  typeof value === 'string' && value.length <= length && Boolean(value.trim())
const utc = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value))

function profile(value: Profile) {
  return value && typeof value.profileKey === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(value.profileKey)
    && label(value.label, 100) && label(value.tenantLabel, 100)
    && ['Sandbox', 'Development', 'Production'].includes(value.environmentType)
}

export function parseSession(value: unknown, csrf: string | null) {
  const session = value as Session
  const invalid = new Error('Invalid session')
  if (!session || !csrf || !handle(csrf) || !handle(session.generation) || !label(session.operatorLabel)
    || !utc(session.expiresAt) || Date.parse(session.expiresAt) <= Date.now()
    || !Array.isArray(session.profiles) || !session.profiles.every(profile)
    || new Set(session.profiles.map(p => p.profileKey)).size !== session.profiles.length) throw invalid
  const scope = session.activeScope
  const access = session.capabilities
  if (!access || access.revealOriginal !== false || access.exportDiagnostics !== false
    || access.readRegistration !== false || typeof access.inspectMaskedText !== 'boolean'
    || access.investigate !== Boolean(scope) || (!scope && access.inspectMaskedText)) throw invalid
  if (scope !== null && (!scope || !session.profiles.some(p => p.profileKey === scope.profileKey)
    || !label(scope.accountLabel) || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(scope.organizationId)
    || /^0{8}-(?:0{4}-){3}0{12}$/.test(scope.organizationId) || scope.captureCoverage !== 'unknown'
    || !['unknown', 'off', 'exceptions', 'all'].includes(scope.loggingSetting)
    || !(utc(scope.settingObservedAt) || (scope.loggingSetting === 'unknown' && scope.settingObservedAt === null)))) throw invalid
  return { session, csrf }
}

export function validContinuation(value: unknown) {
  const result = value as { continuePath: string, expiresAt: string }
  return result?.continuePath === '/auth/continue' && utc(result.expiresAt)
    && Date.parse(result.expiresAt) > Date.now()
}

const messages = new Map([
  ['cancelled', 'Connection cancelled. Choose an environment to try again.'],
  ['capability_denied', 'This account cannot investigate traces here. Ask the environment owner for access.'],
  ['scope_denied', 'Dataverse returned a different organization. Ask your administrator to verify this profile.'],
  ['trace_reads_disabled', 'Trace reads have been disabled. Refresh to check your connection.'],
  ['trace_access_revoked', 'This account cannot read plug-in traces. Contact your Dataverse administrator.'],
  ['profile_denied', 'The selected account does not have access to this environment.'],
  ['authentication_required', 'Sign-in could not be verified. Please try again.'],
  ['service_unavailable', 'Studio could not verify this connection. Try again later.'],
  ['stale_generation', 'Your Studio session changed. Refresh to check the current account.']
])

export function safeMessage(code: unknown) {
  return typeof code === 'string' && messages.has(code) ? messages.get(code)! :
    'Studio could not complete the request. Refresh and try again.'
}
