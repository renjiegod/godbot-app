import {
  deriveRelayAccount, deviceIdFor, fromBase64Url, generateKeyPair, randomToken, relayAccountRequest, relayAccountServer,
  relayGitHubAuthorizationURL, signRelayAccountLink, toBase64Url, verifyRelayAccountLink,
  type RelayAccountDevice, type RelayAccountLink, type RelayAccountSession as Session,
  type RelayGitHubFlow, type RelayGitHubPoll,
} from '../../godbot/link/index.ts'
import type { SavedMachine } from '../machine/model.ts'
import type { PhoneIdentity, SavedComputer } from '../store.ts'

export const DEFAULT_RELAY = 'wss://123.57.160.164/v1/link'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const bearerToken = /^[A-Za-z0-9_-]{32,256}$/
const gitHubUsername = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,38}$/

export interface RelayAccountSession extends Session {
  server: string
  teamIdentity: PhoneIdentity
  machineIdentity: PhoneIdentity
}

export interface RelayCredentials {
  server: string
  username: string
  password: string
  register: boolean
}

export interface PendingGitHubLogin {
  server: string
  flowToken: string
  authorizationURL: string
  expiresAt: number
  pollAfterMs: number
  teamIdentity: PhoneIdentity
  machineIdentity: PhoneIdentity
}

function newIdentity(): PhoneIdentity {
  const keys = generateKeyPair()
  return { deviceId: deviceIdFor(keys.publicKey), ...keys, accessToken: randomToken() }
}

async function request<T>(server: string, path: string, options: Parameters<typeof relayAccountRequest>[2] = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, 12_000)
  if (options.signal?.aborted) abort()
  else options.signal?.addEventListener('abort', abort, { once: true })
  try {
    return await relayAccountRequest<T>(server, path, { ...options, signal: controller.signal })
  } finally {
    options.signal?.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}

function selectedRelay(address: string): string {
  try { return relayAccountServer(address) } catch { throw new Error('Enter a valid relay server address.') }
}

function linkFor(identity: PhoneIdentity, kind: 'team-client' | 'computer-client') {
  return { deviceId: identity.deviceId, identityKey: identity.publicKey, kind, role: 'client' as const }
}

export async function signInToRelay({ server: address, username, password, register }: RelayCredentials, name: string) {
  const server = selectedRelay(address)
  const proof = await deriveRelayAccount(server, username, password)
  const session = await request<Session>(server, register ? '/v1/account/register' : '/v1/account/login', {
    method: 'POST',
    body: {
      username: proof.username, loginProof: proof.loginProof, name,
      ...(register ? { accountKey: proof.accountKey } : {}),
    },
  })
  if (session?.provider !== undefined || session?.username !== proof.username || !uuid.test(session.accountId) || !uuid.test(session.deviceId) ||
      typeof session.token !== 'string' || !bearerToken.test(session.token)) {
    throw new Error('The relay returned an invalid account session.')
  }
  if (session.accountKey !== proof.accountKey) throw new Error('The relay account identity could not be verified.')
  const enrolled = {
    accountId: session.accountId, username: session.username, deviceId: session.deviceId, token: session.token,
    accountKey: proof.accountKey, server, teamIdentity: newIdentity(), machineIdentity: newIdentity(),
  }
  const registration = (identity: PhoneIdentity, kind: 'team-client' | 'computer-client') => {
    const link = linkFor(identity, kind)
    return {
      ...link, accessToken: identity.accessToken,
      signature: signRelayAccountLink(proof.signingSeed, session.accountId, session.deviceId, link),
    }
  }
  try {
    await request(server, '/v1/account/devices/links', {
      method: 'POST', token: session.token,
      body: { links: [registration(enrolled.teamIdentity, 'team-client'), registration(enrolled.machineIdentity, 'computer-client')] },
    })
  } catch (failure) {
    await revokeRelayDevice(enrolled, enrolled.deviceId).catch(() => {})
    throw failure
  }
  return enrolled
}

export async function relaySupportsGitHub(address: string, signal?: AbortSignal): Promise<boolean> {
  const response = await request<{ github?: unknown }>(selectedRelay(address), '/v1/account/providers', { signal })
  return response?.github === true
}

export async function startRelayGitHub(address: string, name: string, signal?: AbortSignal): Promise<PendingGitHubLogin> {
  const server = selectedRelay(address)
  const teamIdentity = newIdentity(), machineIdentity = newIdentity()
  const links = [
    { ...linkFor(teamIdentity, 'team-client'), accessToken: teamIdentity.accessToken },
    { ...linkFor(machineIdentity, 'computer-client'), accessToken: machineIdentity.accessToken },
  ]
  const started = await request<RelayGitHubFlow>(server, '/v1/account/github/start', {
    method: 'POST', body: { name, links }, signal,
  })
  if (typeof started?.flowToken !== 'string' || !bearerToken.test(started.flowToken)) {
    throw new Error('The relay returned an invalid GitHub sign-in response.')
  }
  try {
    if (typeof started.authorizationURL !== 'string' ||
        !Number.isInteger(started.expiresInMs) || started.expiresInMs <= 0 || started.expiresInMs > 900_000 ||
        !Number.isInteger(started.pollAfterMs) || started.pollAfterMs <= 0 || started.pollAfterMs >= started.expiresInMs) {
      throw new Error('The relay returned an invalid GitHub sign-in response.')
    }
    return {
      server, flowToken: started.flowToken, authorizationURL: relayGitHubAuthorizationURL(started.authorizationURL),
      expiresAt: Date.now() + started.expiresInMs, pollAfterMs: Math.max(started.pollAfterMs, 1_000),
      teamIdentity, machineIdentity,
    }
  } catch (failure) {
    void cancelRelayGitHub({ server, flowToken: started.flowToken }).catch(() => {})
    throw failure
  }
}

export async function completeRelayGitHub(flow: PendingGitHubLogin, signal?: AbortSignal): Promise<RelayAccountSession | null> {
  const result = await request<RelayGitHubPoll>(flow.server, '/v1/account/github/complete', {
    method: 'POST', body: { flowToken: flow.flowToken }, signal,
  })
  if (result?.status === 'pending') return null
  const session = result?.status === 'complete' ? result.session : undefined
  if (session?.provider !== 'github' || typeof session.username !== 'string' || !gitHubUsername.test(session.username) ||
      typeof session.accountId !== 'string' || !uuid.test(session.accountId) ||
      typeof session.deviceId !== 'string' || !uuid.test(session.deviceId) ||
      typeof session.token !== 'string' || !bearerToken.test(session.token) || !validAccountKey(session.accountKey)) {
    throw new Error('The relay returned an invalid account session.')
  }
  return {
    accountId: session.accountId, deviceId: session.deviceId, username: session.username, provider: session.provider,
    token: session.token, accountKey: session.accountKey, server: flow.server,
    teamIdentity: flow.teamIdentity, machineIdentity: flow.machineIdentity,
  }
}

function validAccountKey(value: string): boolean {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false
  const decoded = fromBase64Url(value)
  return decoded.length === 32 && toBase64Url(decoded) === value
}

export async function cancelRelayGitHub(flow: Pick<PendingGitHubLogin, 'server' | 'flowToken'>): Promise<void> {
  await request(flow.server, '/v1/account/github/flow', { method: 'DELETE', token: flow.flowToken })
}

export function githubLoginError(failure: unknown): string {
  switch ((failure as { code?: string } | null)?.code) {
    case 'GITHUB_DENIED': return 'GitHub authorization was denied. Try signing in again.'
    case 'GITHUB_FLOW_EXPIRED': return 'GitHub sign-in expired. Try again.'
    case 'GITHUB_UNAVAILABLE': return 'GitHub sign-in is unavailable on this relay.'
    default: return accountError(failure, false)
  }
}

export function verifiedDevices(session: RelayAccountSession, devices: unknown): RelayAccountDevice[] {
  if (!Array.isArray(devices)) throw new Error('The relay returned an invalid device list.')
  return devices.flatMap(device => {
    if (!device || typeof device.deviceId !== 'string' || !uuid.test(device.deviceId) ||
        typeof device.name !== 'string' || !Array.isArray(device.links)) return []
    const links = device.links.filter((link: RelayAccountLink | null) =>
      !!link && verifyRelayAccountLink(session.accountKey, session.accountId, device.deviceId, link))
    return [{ deviceId: device.deviceId, name: device.name, links, lastSeen: Number(device.lastSeen) || 0 }]
  })
}

export async function listRelayDevices(session: RelayAccountSession): Promise<RelayAccountDevice[]> {
  const response = await request<{ devices: unknown }>(session.server, '/v1/account/devices', { token: session.token })
  return verifiedDevices(session, response?.devices)
}

export async function revokeRelayDevice(session: RelayAccountSession, deviceId: string): Promise<void> {
  if (!uuid.test(deviceId)) throw new Error('The relay returned an invalid device list.')
  await request(session.server, '/v1/account/devices/' + deviceId, { method: 'DELETE', token: session.token })
}

const deviceNameEncoder = new TextEncoder()
const invalidDeviceName = 'Enter a device name up to 128 bytes without control characters.'

export function relayDeviceName(value: string): string | null {
  const name = value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
  return name && !/\p{Cc}/u.test(name) && deviceNameEncoder.encode(name).length <= 128 ? name : null
}

export async function renameRelayDevice(session: RelayAccountSession, deviceId: string, value: string): Promise<string> {
  if (!uuid.test(deviceId)) throw new Error('The relay returned an invalid device list.')
  const name = relayDeviceName(value)
  if (name === null) throw new Error(invalidDeviceName)
  try {
    await request(session.server, '/v1/account/devices/' + deviceId, {
      method: 'PATCH', token: session.token, body: { name },
    })
  } catch (failure) {
    const code = (failure as { code?: string } | null)?.code
    if (code === 'INVALID_REQUEST') throw new Error(invalidDeviceName)
    if (code === 'NOT_FOUND') throw new Error('This relay does not support renaming devices yet.')
    throw failure
  }
  return name
}

export function accountComputer(session: RelayAccountSession, device: RelayAccountDevice, kind: 'team-host' | 'computer-host'): SavedComputer | null {
  const link = device.links.find(item => item.kind === kind && item.role === 'host')
  if (!link || device.deviceId === session.deviceId) return null
  return {
    server: session.server, hostDeviceId: link.deviceId, hostKey: link.identityKey, name: device.name || link.deviceId,
    relayAccount: { sessionId: session.deviceId, kind },
  }
}

export function accountMachines(session: RelayAccountSession, devices: RelayAccountDevice[]): SavedMachine[] {
  return devices.flatMap(device => {
    const computer = accountComputer(session, device, 'computer-host')
    if (!computer) return []
    return [{ ...computer, kind: 'machine', os: '', account: '', desktop: false, terminal: false, lastConnected: 0 }]
  })
}

export function accountStatus(failure: unknown): number | undefined {
  return (failure as { status?: number } | null)?.status
}

export function accountError(failure: unknown, authenticated: boolean): string {
  const status = accountStatus(failure)
  if (status === 401) return authenticated ? 'Your relay account session ended. Sign in again.' : 'The relay could not verify this account name or password.'
  if (status === 404) return authenticated ? 'The relay account device is unavailable.' : 'This relay does not support accounts yet.'
  if (status === 409 && !authenticated) return 'This account name is already in use.'
  if (failure instanceof TypeError || (failure as { name?: string } | null)?.name === 'AbortError') return 'Could not reach the relay account service.'
  return failure instanceof Error ? failure.message : 'Could not reach the relay account service.'
}
