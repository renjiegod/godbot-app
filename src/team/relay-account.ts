import {
  deriveRelayAccount, deviceIdFor, generateKeyPair, randomToken, relayAccountRequest, relayAccountServer,
  signRelayAccountLink, verifyRelayAccountLink, type RelayAccountDevice, type RelayAccountLink,
  type RelayAccountSession as Session,
} from '../../godbot/link/index.ts'
import type { SavedMachine } from '../machine/model.ts'
import type { PhoneIdentity, SavedComputer } from '../store.ts'

export const DEFAULT_RELAY = 'wss://123.57.160.164/v1/link'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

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

function newIdentity(): PhoneIdentity {
  const keys = generateKeyPair()
  return { deviceId: deviceIdFor(keys.publicKey), ...keys, accessToken: randomToken() }
}

async function request<T>(server: string, path: string, options: Parameters<typeof relayAccountRequest>[2] = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    return await relayAccountRequest<T>(server, path, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function signInToRelay({ server: address, username, password, register }: RelayCredentials, name: string) {
  let server: string
  try { server = relayAccountServer(address) } catch { throw new Error('Enter a valid relay server address.') }
  const proof = await deriveRelayAccount(server, username, password)
  const session = await request<Session>(server, register ? '/v1/account/register' : '/v1/account/login', {
    method: 'POST',
    body: {
      username: proof.username, loginProof: proof.loginProof, name,
      ...(register ? { accountKey: proof.accountKey } : {}),
    },
  })
  if (session?.username !== proof.username || !uuid.test(session.accountId) || !uuid.test(session.deviceId) ||
      typeof session.token !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(session.token)) {
    throw new Error('The relay returned an invalid account session.')
  }
  if (session.accountKey !== proof.accountKey) throw new Error('The relay account identity could not be verified.')
  const enrolled = {
    accountId: session.accountId, username: session.username, deviceId: session.deviceId, token: session.token,
    accountKey: proof.accountKey, server, teamIdentity: newIdentity(), machineIdentity: newIdentity(),
  }
  const registration = (identity: PhoneIdentity, kind: 'team-client' | 'computer-client') => {
    const link = { deviceId: identity.deviceId, identityKey: identity.publicKey, kind, role: 'client' as const }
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
