import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import type { RelayAccountDevice } from '../../godbot/link/index.ts'
import { clearAccount, loadAccount, saveAccount } from '../store.ts'
import {
  accountError, accountStatus, cancelRelayGitHub, completeRelayGitHub, githubLoginError, listRelayDevices,
  revokeRelayDevice, signInToRelay, startRelayGitHub,
  type PendingGitHubLogin, type RelayAccountSession, type RelayCredentials,
} from './relay-account.ts'
import { TransferClient, TransferError } from './transfers.ts'

const DEVICE_REFRESH_MS = 15_000

// Opening GitHub backgrounds the app. Resume when the app becomes active, but
// keep the minimum delay requested by the relay even after a quick return.
function waitForGitHubPoll(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    let elapsed = false
    const finish = () => {
      clearTimeout(timer)
      subscription.remove()
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const pollIfReady = () => {
      if (elapsed && (AppState.currentState === 'active' || AppState.currentState === null)) finish()
    }
    const subscription = AppState.addEventListener('change', pollIfReady)
    const timer = setTimeout(() => { elapsed = true; pollIfReady() }, delay)
    if (signal.aborted) finish()
    else signal.addEventListener('abort', finish, { once: true })
  })
}

function phoneName(): string {
  const info = Platform.constants as { Manufacturer?: string; Model?: string }
  return [info.Manufacturer, info.Model].filter(Boolean).join(' ').slice(0, 100) || 'Android phone'
}

export function useRelayAccount(enabled: boolean) {
  const [session, setSession] = useState<RelayAccountSession | null>(null)
  const [devices, setDevices] = useState<RelayAccountDevice[] | null>(null)
  const [ready, setReady] = useState(!enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [githubAuthorization, setGitHubAuthorization] = useState<{ url: string | null } | null>(null)
  const githubLogin = useRef<AbortController | null>(null)
  const activeSession = useRef<RelayAccountSession | null>(null)
  const inFlight = useRef<Promise<void> | null>(null)
  const buttonInFlight = useRef(false)
  const setCurrent = useCallback((current: RelayAccountSession | null) => {
    activeSession.current = current
    setSession(current)
  }, [])

  useEffect(() => {
    if (!enabled) return
    let live = true
    void loadAccount().then(saved => {
      if (live) setCurrent(saved?.session ?? null)
    }).catch(failure => {
      if (live) setError(accountError(failure, true))
    }).finally(() => { if (live) setReady(true) })
    return () => { live = false }
  }, [enabled, setCurrent])

  useEffect(() => () => githubLogin.current?.abort(), [])

  const forget = useCallback(async (current: RelayAccountSession) => {
    await clearAccount(current.deviceId)
    setDevices(null)
    setCurrent(null)
  }, [setCurrent])

  const operate = useCallback((task: () => Promise<void>, current: RelayAccountSession | null, visible = true) => {
    if (visible ? buttonInFlight.current : inFlight.current !== null) return
    if (visible) { buttonInFlight.current = true; setBusy(true) }
    const previous = inFlight.current ?? Promise.resolve()
    const operation = previous.then(async () => {
      if ((current?.deviceId ?? null) !== (activeSession.current?.deviceId ?? null)) return
      try {
        await task()
        setError(null)
      } catch (failure) {
        if (current && accountStatus(failure) === 401) await forget(current)
        setError(accountError(failure, !!current))
      }
    }).catch(failure => setError(accountError(failure, !!current))).finally(() => {
      if (inFlight.current === operation) inFlight.current = null
      if (visible) { buttonInFlight.current = false; setBusy(false) }
    })
    inFlight.current = operation
  }, [forget])

  const refresh = useCallback((visible = true) => {
    if (!session) return
    void operate(async () => { setDevices(await listRelayDevices(session)) }, session, visible)
  }, [operate, session])

  useEffect(() => {
    if (!session) return
    refresh(false)
    const interval = setInterval(() => { if (AppState.currentState === 'active') refresh(false) }, DEVICE_REFRESH_MS)
    const state = AppState.addEventListener('change', next => { if (next === 'active') refresh(false) })
    return () => { clearInterval(interval); state.remove() }
  }, [refresh, session])

  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    let settled = false
    let inFlight = false
    const register = () => {
      if (settled || inFlight || controller.signal.aborted || activeSession.current !== session) return
      inFlight = true
      const attempt = new AbortController()
      const abort = () => attempt.abort()
      controller.signal.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(abort, 12_000)
      void TransferClient.open(session, attempt.signal).then(client => client.register()).then(() => {
        settled = true
      }).catch(failure => {
        // Older relays can still provide account sign-in and device management.
        if (failure instanceof TransferError && failure.status === 404) settled = true
      }).finally(() => {
        clearTimeout(timeout)
        controller.signal.removeEventListener('abort', abort)
        inFlight = false
      })
    }
    register()
    const interval = setInterval(() => { if (AppState.currentState === 'active') register() }, DEVICE_REFRESH_MS)
    const state = AppState.addEventListener('change', next => { if (next === 'active') register() })
    return () => { controller.abort(); clearInterval(interval); state.remove() }
  }, [session])

  const persistLogin = async (signedIn: RelayAccountSession, signal?: AbortSignal): Promise<boolean> => {
    try {
      if (!signal?.aborted) await saveAccount(signedIn)
      if (signal?.aborted) {
        await clearAccount(signedIn.deviceId)
        await revokeRelayDevice(signedIn, signedIn.deviceId).catch(() => {})
        return false
      }
    } catch (failure) {
      await revokeRelayDevice(signedIn, signedIn.deviceId).catch(() => {})
      throw failure
    }
    setDevices(null)
    setCurrent(signedIn)
    return true
  }

  const readAfterLogin = async (signedIn: RelayAccountSession) => {
    try {
      setDevices(await listRelayDevices(signedIn))
    } catch (failure) {
      if (accountStatus(failure) === 401) await forget(signedIn)
      throw new Error(accountError(failure, true))
    }
  }

  const login = (credentials: RelayCredentials) => void operate(async () => {
    const signedIn = await signInToRelay(credentials, phoneName())
    await persistLogin(signedIn)
    await readAfterLogin(signedIn)
  }, null)

  const loginWithGitHub = (server: string) => {
    if (buttonInFlight.current || activeSession.current) return
    const controller = new AbortController()
    githubLogin.current = controller
    setGitHubAuthorization({ url: null })
    void operate(async () => {
      const { signal } = controller
      let flow: PendingGitHubLogin | undefined
      let saved = false
      try {
        flow = await startRelayGitHub(server, phoneName(), signal)
        if (signal.aborted) return
        setGitHubAuthorization({ url: flow.authorizationURL })
        await Linking.openURL(flow.authorizationURL).catch(() => { throw new Error('Could not open GitHub in your browser.') })

        while (!signal.aborted) {
          const remaining = flow.expiresAt - Date.now()
          if (remaining <= 0) throw new Error('GitHub sign-in expired. Try again.')
          await waitForGitHubPoll(Math.min(flow.pollAfterMs, remaining), signal)
          if (signal.aborted) return
          if (Date.now() >= flow.expiresAt) throw new Error('GitHub sign-in expired. Try again.')
          const signedIn = await completeRelayGitHub(flow, signal)
          if (signedIn) {
            saved = await persistLogin(signedIn, signal)
            if (saved) await readAfterLogin(signedIn)
            return
          }
        }
      } catch (failure) {
        if (!signal.aborted) throw new Error(githubLoginError(failure))
      } finally {
        if (!saved && flow) void cancelRelayGitHub(flow).catch(() => {})
        githubLogin.current = null
        setGitHubAuthorization(null)
      }
    }, null)
  }

  const reopenGitHub = () => {
    if (!githubAuthorization?.url || githubLogin.current?.signal.aborted) return
    void Linking.openURL(githubAuthorization.url).catch(() => setError('Could not open GitHub in your browser.'))
  }

  const cancelGitHub = useCallback(() => { githubLogin.current?.abort() }, [])

  const revoke = (id: string) => {
    if (!session) return
    void operate(async () => {
      await revokeRelayDevice(session, id)
      setDevices(current => current?.filter(device => device.deviceId !== id) ?? null)
      setDevices(await listRelayDevices(session))
    }, session)
  }

  const signOut = () => {
    if (!session) return
    void operate(async () => {
      try {
        await revokeRelayDevice(session, session.deviceId)
      } catch (failure) {
        if (accountStatus(failure) !== 404 && accountStatus(failure) !== 401) {
          await forget(session)
          throw new Error('Signed out on this phone. Remove it from the account on another device if it still appears.')
        }
      }
      await forget(session)
    }, session)
  }

  return { session, devices, ready, busy, error, login, loginWithGitHub, githubAuthorization, reopenGitHub, cancelGitHub, refresh, revoke, signOut }
}
