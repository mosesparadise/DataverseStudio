import { createHash, randomBytes } from 'node:crypto';
import { ConfidentialClientApplication } from '@azure/msal-node';
import { createReader, validId, Problem } from './dataverse.mjs';

export const ORIGIN = 'http://localhost:4317';
const REDIRECT = ORIGIN + '/auth/callback';
const LOGIN = 'https://login.microsoftonline.com';
export const randomId = () => randomBytes(32).toString('base64url');

// Keep the app credentials out of profile objects, logs and serialized responses.
// Only a validated, server-owned profile can be used to create an MSAL client.
const registrations = new WeakMap();

export function validateConfig(config, variables = {}) {
  if (!config) return { environments: [] };
  if (typeof variables === 'string') variables = { STUDIO_CLIENT_SECRET: variables };
  if (!Array.isArray(config.environments) || !config.environments.length)
    throw new Error('Configure at least one Dataverse environment.');
  if (Object.hasOwn(config, 'secret') || Object.hasOwn(config, 'clientSecret'))
    throw new Error('Remove inline credentials and configure an environment variable using secretEnv.');

  const keys = new Set();
  const environments = config.environments.map(entry => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid environment profile.');
    const { key, name, url, organizationId, type } = entry;
    if (typeof key !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(key) || keys.has(key) ||
        typeof name !== 'string' || !name.trim() || name.length > 100 || !validId(organizationId) ||
        !['Production','Sandbox','Development'].includes(type))
      throw new Error('Invalid profile. Check key, name, organizationId and type.');
    if (typeof url !== 'string' || !/^https:\/\/[a-z0-9][a-z0-9-]*\.crm\d*\.dynamics\.com\/?$/i.test(url))
      throw new Error('Expected a commercial Dataverse HTTPS origin, such as https://org.crm4.dynamics.com.');
    if (Object.hasOwn(entry, 'secret') || Object.hasOwn(entry, 'clientSecret'))
      throw new Error('Remove inline credentials and configure an environment variable using secretEnv.');

    const tenantId = entry.tenantId ?? config.tenantId;
    const clientId = entry.clientId ?? config.clientId;
    if (!validId(tenantId) || !validId(clientId))
      throw new Error('Set valid tenantId and clientId GUIDs for profile ' + key + '.');
    const usesDefaultTenant = validId(config.tenantId) && config.tenantId.toLowerCase() === tenantId.toLowerCase();
    const tenantName = entry.tenantName ?? (usesDefaultTenant ? config.tenantName : undefined);
    if (tenantName !== undefined && (typeof tenantName !== 'string' || !tenantName.trim() || tenantName.length > 100))
      throw new Error('Choose a short tenantName for profile ' + key + '.');
    const secretEnv = entry.secretEnv ?? config.secretEnv ?? 'STUDIO_CLIENT_SECRET';
    if (typeof secretEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(secretEnv))
      throw new Error('Use a valid environment variable name for secretEnv in profile ' + key + '.');
    const secret = Object.hasOwn(variables, secretEnv) ? variables[secretEnv] : undefined;
    if (typeof secret !== 'string' || !secret.trim())
      throw new Error('Set ' + secretEnv + ' for profile ' + key + ' before starting Studio.');

    keys.add(key);
    const profile = Object.freeze({
      key, name: name.trim(), type, url: new URL(url).origin, organizationId: organizationId.toLowerCase(),
      ...(tenantName ? { tenantName: tenantName.trim() } : {})
    });
    registrations.set(profile, Object.freeze({
      tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase(), secret
    }));
    return profile;
  });
  return { environments: Object.freeze(environments) };
}

function registration(config, profile) {
  if (!config.environments.includes(profile) || !registrations.has(profile))
    throw new Problem(403, 'Select an approved environment.');
  return registrations.get(profile);
}

export function makeClient({ clientId, tenantId, secret }) {
  return new ConfidentialClientApplication({
    auth: { clientId, authority: LOGIN + '/' + tenantId, clientSecret: secret },
    system: { loggerOptions: { loggerCallback() {}, piiLoggingEnabled: false } }
  });
}

// Each login has its own MSAL token cache. No cross-user account lookup or persistent token store.
export async function begin(config, profile, clientFactory = makeClient) {
  const client = clientFactory(registration(config, profile));
  const state = randomId(), nonce = randomId(), verifier = randomId();
  const scopes = [profile.url + '/user_impersonation'];
  const common = { scopes, redirectUri: REDIRECT, nonce, state };
  const target = new URL(await client.getAuthCodeUrl({
    ...common, responseMode: 'query', prompt: 'select_account',
    codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
    codeChallengeMethod: 'S256'
  }));
  if (target.origin !== LOGIN || target.username || target.password) throw new Error('Invalid Entra endpoint.');
  return { client, common, verifier, profile, target: target.href, expires: Date.now() + 5 * 60000 };
}

export async function finish(config, login, params, fetchImpl, signal) {
  if (!login || Date.now() >= login.expires || params.getAll('state').length !== 1 ||
      params.get('state') !== login.common.state || params.has('error') ||
      params.getAll('code').length !== 1 || !params.get('code'))
    throw new Problem(400, 'Sign-in did not complete. Start again in this browser.');
  const { client, common, verifier, profile } = login;
  const { tenantId, clientId } = registration(config, profile);
  const code = params.get('code');
  const auth = await client.acquireTokenByCode(
    { ...common, code, codeVerifier: verifier }, { code, state: params.get('state') }
  );
  const claims = auth?.idTokenClaims;
  if (auth?.tenantId?.toLowerCase() !== tenantId ||
      (claims?.tid != null && claims.tid.toLowerCase() !== tenantId) ||
      (claims?.aud != null && claims.aud.toLowerCase() !== clientId) ||
      claims?.nonce !== common.nonce || !auth.account?.homeAccountId)
    throw new Problem(403, 'Sign-in did not match the configured tenant or session.');

  const account = auth.account;
  const reader = createReader(profile, async forceRefresh => {
    try {
      const token = await client.acquireTokenSilent({ account, scopes: common.scopes, forceRefresh });
      if (!token?.accessToken || token.tenantId?.toLowerCase() !== tenantId ||
          token.account?.homeAccountId !== account.homeAccountId)
        throw new Error('Token mismatch');
      return token.accessToken;
    } catch {
      throw new Problem(401, 'Sign-in expired. Reconnect to this environment.');
    }
  }, fetchImpl);
  const { userId, setting } = await reader.verify(signal);
  return { key: profile.key, user: account.username || userId, userId, setting, reader };
}
