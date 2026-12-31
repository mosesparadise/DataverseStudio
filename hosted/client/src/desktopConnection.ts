// WebKit serializes Origin as "null" on same-origin POSTs with no-referrer.
// Keep the exact Origin required by the private desktop engine. No referrer
// may leave the engine's own origin, including on a redirect.
export function desktopRequestOptions(options?: RequestInit): RequestInit {
  return {
    ...options, mode: 'same-origin', redirect: 'error', cache: 'no-store',
    referrerPolicy: options?.method === 'POST' ? 'same-origin' : 'no-referrer'
  }
}

export type DesktopConnection = {
  origin: string
  tenantId?: string
  clientId?: string
  organizationId?: string
}

type Parsed = { ok: true, value: DesktopConnection } | { ok: false, error: string, sensitive: boolean }

export function isDesktopGuid(value: string): boolean {
  return typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value) &&
    value !== '00000000-0000-0000-0000-000000000000'
}

const keys = {
  origin: /^(?:url|service ?ur[il]|server)$/i,
  clientId: /^(?:app|application|client) ?id$/i,
  tenantId: /^(?:directory|tenant) ?id$/i,
  organizationId: /^(?:org|organization) ?id$/i,
  authType: /^auth(?:entication)? ?type$/i,
  redirectUri: /^(?:redirect ?uri|reply ?url)$/i,
  loginPrompt: /^login ?prompt$/i,
  skipDiscovery: /^skip ?discovery$/i,
  requireNewInstance: /^require ?new ?instance$/i
}
type Key = keyof typeof keys
const names = Object.keys(keys) as Key[]
const commercial = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.crm[0-9]{0,2}\.dynamics\.com\/?$/i

// Validate the text before a URL parser can discard ports, paths or embedded controls.
export function sandboxOrigin(input: string): string | null {
  const field = input.trim()
  if (!commercial.test(field) || /^https:\/\/globaldisco\./i.test(field)) return null
  return field.toLowerCase().replace(/\/$/, '')
}
const syntax = 'Use key=value pairs separated by semicolons. Check for empty values and unmatched quotes.'
const credentials = 'Remove credentials, usernames and tokens. Studio uses interactive Microsoft sign-in.'
const oauth = 'Use AuthType=OAuth for interactive Microsoft sign-in.'
const credentialNames = /(?:user|uid|upn|loginhint|pass(?:word|wd|phrase)|pwd|secret|token|credential|certificate|thumbprint|key|assertion|authorization|bearer|authcode|accesscode|sas)[a-z]*=/i

function fail(error: string, sensitive = false): Parsed {
  return { ok: false, error, sensitive }
}

// This is an allowlist for desktop sign-in, never a string to forward to an SDK or server.
export function parseDesktopConnection(raw: string): Parsed {
  if (typeof raw !== 'string') return fail(syntax)
  if (raw.length > 4096) return fail('Use a connection string of at most 4096 characters.', true)
  if (!raw.trim()) return fail('Paste a Dataverse connection string.')

  // Scan the whole paste before reporting syntax errors. A later secret must still clear the input.
  const compact = raw.replace(/[\s._'"\-]/g, '')
  if (/[@?#]/.test(raw) || credentialNames.test(compact)) return fail(credentials, true)
  if (/auth(?:entication)?type=(?!oauth(?:;|$))/i.test(compact)) return fail(oauth, true)
  if (/[^\t\r\n\x20-\x7e]/.test(raw)) return fail(syntax)

  const value: DesktopConnection = { origin: '' }
  const seen = new Set<Key>()
  const text = raw.trim().replace(/;$/, '')
  const pairs = /^https?:\/\//i.test(text) && !text.includes(';') ? ['Url=' + text] : text.split(';')
  // No permitted value contains a semicolon, equal sign or embedded quote, even when quoted.
  for (const part of pairs) {
    const pair = part.split('=')
    if (pair.length !== 2 || !pair[0].trim()) return fail(syntax)
    const name = pair[0].trim()
    const key = names.find(k => keys[k].test(name))
    if (!key) return fail('Remove unsupported options. Start with Url, TenantId and ClientId.')
    if (seen.has(key)) return fail('Specify each setting only once, including alternate names for the same field.')
    seen.add(key)

    const field = pair[1].trim().replace(/^(['"])(.*)\1$/, '$2')
    if (!field || /['"]/.test(field)) return fail(syntax)
    switch (key) {
      case 'origin': {
        const normalized = sandboxOrigin(field)
        if (!normalized || field !== field.trim())
          return fail('Use the HTTPS organization root URL, for example https://yourorg.crm4.dynamics.com.')
        value.origin = normalized
        break
      }
      case 'tenantId':
      case 'clientId':
      case 'organizationId':
        if (!isDesktopGuid(field)) return fail('Enter each ID as a nonzero GUID, including hyphens.')
        value[key] = field.toLowerCase()
        break
      case 'authType':
        if (!/^oauth$/i.test(field)) return fail(oauth, true)
        break
      case 'redirectUri':
        if (!/^http:\/\/localhost\/?$/i.test(field)) return fail('Use RedirectUri=http://localhost or omit it.')
        break
      case 'loginPrompt':
        // Compatible hints never override MSAL's interactive account selection.
        if (!/^(auto|always|selectaccount)$/i.test(field))
          return fail('Use LoginPrompt=Auto, Always or SelectAccount. Studio opens Microsoft sign-in.')
        break
      case 'skipDiscovery':
        if (!/^false$/i.test(field)) return fail('Studio verifies sandbox access. Omit SkipDiscovery or set it to false.')
        break
      case 'requireNewInstance':
        if (!/^true$/i.test(field)) return fail('Studio starts a fresh sign-in. Omit RequireNewInstance or set it to true.')
        break
    }
  }
  return value.origin ? { ok: true, value } : fail('Add Url with the HTTPS address of your Dataverse sandbox.')
}
