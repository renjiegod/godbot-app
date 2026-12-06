import { matchingTransferKeys, transferFingerprint, transferID, type TransferKeys } from './transfer-crypto.ts'

export interface TransferDevice extends TransferKeys {
  deviceId: string
  name: string
}

export interface TransferState {
  accountId: string
  deviceId: string
  retentionDays: number
  devices: TransferDevice[]
}

export function accountTransferState(raw: unknown, scope: Pick<TransferState, 'accountId' | 'deviceId'>, ownKeys: TransferKeys): TransferState {
  const state = raw as Partial<TransferState> | null
  if (!state || state.accountId !== scope.accountId || state.deviceId !== scope.deviceId ||
      typeof state.retentionDays !== 'number' || !Number.isSafeInteger(state.retentionDays) ||
      state.retentionDays <= 0 || !Array.isArray(state.devices)) {
    throw new Error('Invalid transfer account state.')
  }
  const seen = new Set<string>()
  for (const device of state.devices) {
    if (!device || typeof device.deviceId !== 'string' || !transferID.test(device.deviceId) ||
        typeof device.name !== 'string' || seen.has(device.deviceId)) {
      throw new Error('Invalid transfer account state.')
    }
    seen.add(device.deviceId)
    transferFingerprint(device) // Validates both public keys before a directory entry can be used.
  }
  const local = state.devices.find(device => device.deviceId === scope.deviceId)
  if (!local || !matchingTransferKeys(ownKeys, local)) throw new Error('The device keys have changed.')
  return { accountId: state.accountId, deviceId: state.deviceId, retentionDays: state.retentionDays, devices: state.devices }
}

export function reconcileTransferKeys(pinned: TransferKeys | undefined, listed: TransferKeys | undefined): TransferKeys | undefined {
  if (pinned && listed && !matchingTransferKeys(pinned, listed)) throw new Error('The device keys have changed.')
  if (pinned || !listed) return pinned
  return { encryptionKey: listed.encryptionKey, signingKey: listed.signingKey }
}
