// Endpoints that can hand out or change secrets/capabilities need a device
// unlock, every time. Cancel means the call was never sent.
import * as LocalAuth from 'expo-local-authentication'
import { t } from '../ui/i18n.ts'

export const GATED = new Set([
  'provider-key', 'provider-add', 'provider-remove',
  'secret-set', 'secret-update', 'secret-delete', 'secret-allow',
  'connector-connect', 'connector-disconnect', 'connector-retry',
  'connector-client', 'connector-sign-in-code',
  'capability-save', 'capability-delete', 'capability-approve', 'bot-capability', 'bot-skill-set',
  'update-install', 'dsh-update-install', 'update-restart', 'host-restart',
  // Signs a CLI on the computer in to an account (local-sign-in.ts).
  'local-agent-login-start',
])

export async function ensureUnlock(endpoint: string, payload?: unknown): Promise<void> {
  const createsWebhook = endpoint === 'automation-create' &&
    (payload as { trigger?: { kind?: string } } | null)?.trigger?.kind === 'webhook'
  if (!GATED.has(endpoint) && !createsWebhook) return
  const level = await LocalAuth.getEnrolledLevelAsync()
  if (level === LocalAuth.SecurityLevel.NONE) {
    throw Object.assign(new Error(t('Set a screen lock on this phone to do this')), { code: 'unlock/unavailable' })
  }
  const result = await LocalAuth.authenticateAsync({ promptMessage: t('Unlock to continue'), cancelLabel: t('Cancel'), disableDeviceFallback: false })
  if (!result.success) throw Object.assign(new Error(t('Canceled')), { code: 'unlock/canceled' })
}
