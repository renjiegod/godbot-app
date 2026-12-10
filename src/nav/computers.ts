import { createContext } from 'react'
import type { AccountDeviceRow } from '../team/relay-account.ts'

export interface AccountDeviceDirectory {
  deviceId: string
  devices: AccountDeviceRow[] | null
  busy: boolean
  error: string | null
  onOpen: (device: AccountDeviceRow) => void
  onRefresh?: () => void
}

// Callbacks must not ride route params (non-serializable). These change which
// computer the app links to; Boot owns that state.
export interface ComputerActions {
  /** Show pairing for another computer, keeping the current ones. */
  add: () => void
  account: () => void
  transfers: () => void
  accountName?: string
  accountDirectory?: AccountDeviceDirectory
  machines: (appearance?: {theme?: string; accent?: string}) => void
  /** Link to another saved computer now. */
  switchTo: (hostDeviceId: string) => void
  /** Re-read the saved list after it changed elsewhere. */
  reload: () => void
}

const noop = () => {}
export const ComputersCtx = createContext<ComputerActions>({ add: noop, account: noop, transfers: noop, machines: noop, switchTo: noop, reload: noop })
