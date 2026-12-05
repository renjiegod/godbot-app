// Modified for Godbot. See NOTICE.
import * as SecureStore from 'expo-secure-store'
import { deviceIdFor, generateKeyPair, randomToken, type DeviceIdentity, type PairingOffer } from '../godbot/link/index.ts'
import type { ComputerHello, SavedMachine } from './machine/model.ts'
import { forgetPushKey } from './team/push-keys.ts'
import type { RelayAccountSession } from './team/relay-account.ts'

export interface PhoneIdentity extends DeviceIdentity {
  accessToken: string
}

export interface StoredComputer extends SavedComputer { addedAt: number }
interface ComputerList { activeId: string | null; computers: StoredComputer[] }

export type SavedComputer = Omit<PairingOffer, 'code'> & {
  relayAccount?: { sessionId: string; kind: 'team-host' | 'computer-host' }
}

const IDENTITY = 'godbot.identity'
const COMPUTER = 'godbot.computer'
const ACCOUNT = 'godbot.relay-account.v1'
// Keystore-backed storage. The keys never leave this phone, not even in a backup.
const LOCAL = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

function validIdentity(value: unknown): value is PhoneIdentity {
  const identity = value as Partial<PhoneIdentity> | null
  if (typeof identity?.publicKey !== 'string' || typeof identity.privateKey !== 'string' || typeof identity.accessToken !== 'string') return false
  try { return deviceIdFor(identity.publicKey) === identity.deviceId } catch { return false }
}

async function read(key: string): Promise<unknown> {
  const text = await SecureStore.getItemAsync(key, LOCAL)
  if (text === null) return undefined
  try { return JSON.parse(text) } catch { return undefined }
}

export async function loadIdentity(): Promise<PhoneIdentity> {
  const saved = await read(IDENTITY)
  if (validIdentity(saved)) return saved
  const keys = generateKeyPair()
  const identity = { deviceId: deviceIdFor(keys.publicKey), ...keys, accessToken: randomToken() }
  await SecureStore.setItemAsync(IDENTITY, JSON.stringify(identity), LOCAL)
  return identity
}

// The Android foreground service restores the same target as the app.
export async function loadComputer(): Promise<SavedComputer | undefined> {
  const account = await loadAccount()
  if (account?.selected) return account.selected
  const { activeId, computers } = await listComputers()
  return computers.find(item => item.hostDeviceId === activeId) ?? computers[0]
}

async function readLegacy(): Promise<SavedComputer | undefined> {
  const single = await read(COMPUTER) as Partial<SavedComputer> | undefined
  if (typeof single?.server !== 'string' || typeof single.hostDeviceId !== 'string' || typeof single.hostKey !== 'string') return undefined
  return { server: single.server, hostDeviceId: single.hostDeviceId, hostKey: single.hostKey, name: single.name ?? '' }
}


export const COMPUTERS = 'godbot.computers'
const PREFS = 'godbot.prefs'

// The older single-computer key migrates into the list on first read.
export async function listComputers(): Promise<ComputerList> {
  const saved = await read(COMPUTERS) as ComputerList | undefined
  if (saved !== undefined && Array.isArray(saved.computers)) return saved
  const single = await readLegacy()
  const list: ComputerList = single === undefined
    ? { activeId: null, computers: [] }
    : { activeId: single.hostDeviceId, computers: [{ ...single, addedAt: Date.now() }] }
  await SecureStore.setItemAsync(COMPUTERS, JSON.stringify(list), LOCAL)
  await SecureStore.deleteItemAsync(COMPUTER, LOCAL)
  return list
}

export async function addComputer(offer: PairingOffer): Promise<SavedComputer> {
  const list = await listComputers()
  // Pairing again with a known computer (new Server address, new key) replaces its entry in place.
  const known = list.computers.find(item => item.hostDeviceId === offer.hostDeviceId)
  const computer: StoredComputer = { server: offer.server, hostDeviceId: offer.hostDeviceId, hostKey: offer.hostKey, name: offer.name, addedAt: known?.addedAt ?? Date.now() }
  list.computers = known === undefined ? [...list.computers, computer] : list.computers.map(item => item === known ? computer : item)
  list.activeId = computer.hostDeviceId
  await SecureStore.setItemAsync(COMPUTERS, JSON.stringify(list), LOCAL)
  await selectAccountComputer(null)
  return computer
}

export async function setActiveComputer(hostDeviceId: string): Promise<void> {
  const list = await listComputers()
  if (!list.computers.some(item => item.hostDeviceId === hostDeviceId)) return
  list.activeId = hostDeviceId
  await SecureStore.setItemAsync(COMPUTERS, JSON.stringify(list), LOCAL)
  await selectAccountComputer(null)
}

export async function removeComputer(hostDeviceId: string): Promise<StoredComputer[]> {
  const list = await listComputers()
  list.computers = list.computers.filter(item => item.hostDeviceId !== hostDeviceId)
  if (list.activeId === hostDeviceId) list.activeId = list.computers[0]?.hostDeviceId ?? null
  await SecureStore.setItemAsync(COMPUTERS, JSON.stringify(list), LOCAL)
  // Its push key goes too: nothing that computer pushes can be opened here any more.
  await forgetPushKey(hostDeviceId)
  return list.computers
}

export async function readPrefs(): Promise<Record<string, string>> {
  if (prefsCache !== null) return prefsCache
  prefsCache = (await read(PREFS) as Record<string, string> | undefined) ?? {}
  return prefsCache
}
let prefsCache: Record<string, string> | null = null
const prefListeners = new Set<() => void>()
export function onPrefsChange(listener: () => void): () => void {
  prefListeners.add(listener)
  return () => prefListeners.delete(listener)
}
export async function writePrefs(patch: Record<string, string>): Promise<void> {
  prefsCache = { ...(await readPrefs()), ...patch }
  await SecureStore.setItemAsync(PREFS, JSON.stringify(prefsCache), LOCAL)
  prefListeners.forEach(listener => listener())
}

// A machine controller never changes the team selected by the background service.
const MACHINES = 'godbot.machines.v1'
let machineWrites = Promise.resolve()
export async function listMachines(): Promise<SavedMachine[]> {
  const stored = await read(MACHINES)
  return Array.isArray(stored) ? stored : []
}
function updateMachines(edit: (items: SavedMachine[]) => SavedMachine[]) {
  const write = machineWrites.then(async () => {
    const next = edit(await listMachines())
    await SecureStore.setItemAsync(MACHINES, JSON.stringify(next), LOCAL)
  })
  machineWrites = write.catch(() => {})
  return write
}
export async function rememberMachine(offer: SavedComputer, hello: ComputerHello): Promise<SavedMachine> {
  const machine: SavedMachine = {
    kind: 'machine', server: offer.server, hostDeviceId: offer.hostDeviceId, hostKey: offer.hostKey,
    name: hello.name, os: hello.os, account: hello.account, desktop: hello.desktop, terminal: hello.terminal, lastConnected: Date.now(),
  }
  await updateMachines(items => [machine, ...items.filter(x => x.hostDeviceId !== machine.hostDeviceId)])
  return machine
}
export async function markMachineConnected(id: string, hello: ComputerHello): Promise<void> {
  await updateMachines(items => items.map(item => item.hostDeviceId === id ? {
    ...item, name: hello.name, os: hello.os, account: hello.account, desktop: hello.desktop, terminal: hello.terminal, lastConnected: Date.now(),
  } : item))
}
export async function forgetMachine(id: string): Promise<void> {
  await updateMachines(items => items.filter(x => x.hostDeviceId !== id))
}

interface SavedAccount {
  session: RelayAccountSession
  selected: SavedComputer | null
}

export async function loadAccount(): Promise<SavedAccount | null> {
  const saved = await read(ACCOUNT) as SavedAccount | undefined
  if (!saved?.session || typeof saved.session.token !== 'string' || typeof saved.session.deviceId !== 'string' ||
      typeof saved.session.accountKey !== 'string' || typeof saved.session.accountId !== 'string' ||
      typeof saved.session.username !== 'string' || typeof saved.session.server !== 'string' || !validIdentity(saved.session.teamIdentity) ||
      !validIdentity(saved.session.machineIdentity)) return null
  const choice = saved.selected?.relayAccount
  return { session: saved.session, selected: choice?.kind === 'team-host' && choice.sessionId === saved.session.deviceId ? saved.selected : null }
}

let accountWrites = Promise.resolve()
function updateAccount(edit: (before: SavedAccount | null) => SavedAccount | null) {
  const write = accountWrites.then(async () => {
    const before = await loadAccount()
    const next = edit(before)
    if (next === before) return
    if (next === null) await SecureStore.deleteItemAsync(ACCOUNT, LOCAL)
    else await SecureStore.setItemAsync(ACCOUNT, JSON.stringify(next), LOCAL)
  })
  accountWrites = write.catch(() => {})
  return write
}

export function saveAccount(session: RelayAccountSession): Promise<void> {
  return updateAccount(() => ({ session, selected: null }))
}

export function selectAccountComputer(selected: SavedComputer | null, expectedSessionId?: string): Promise<void> {
  return updateAccount(account => {
    if (!account || (expectedSessionId !== undefined && account.session.deviceId !== expectedSessionId)) return account
    if (selected && selected.relayAccount?.sessionId !== account.session.deviceId) return account
    return { session: account.session, selected }
  })
}

export function clearAccount(sessionId: string): Promise<void> {
  return updateAccount(account => account?.session.deviceId === sessionId ? null : account)
}
