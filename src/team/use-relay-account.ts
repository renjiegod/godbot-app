import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import type { RelayAccountDevice } from '../../godbot/link/index.ts'
import { clearAccount, loadAccount, saveAccount } from '../store.ts'
import {
  accountError, accountStatus, listRelayDevices, revokeRelayDevice, signInToRelay,
  type RelayAccountSession, type RelayCredentials,
} from './relay-account.ts'

const DEVICE_REFRESH_MS = 15_000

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

  const login = (credentials: RelayCredentials) => void operate(async () => {
    const signedIn = await signInToRelay(credentials, phoneName())
    try {
      await saveAccount(signedIn)
    } catch (failure) {
      await revokeRelayDevice(signedIn, signedIn.deviceId).catch(() => {})
      throw failure
    }
    setDevices(null)
    setCurrent(signedIn)
    try {
      setDevices(await listRelayDevices(signedIn))
    } catch (failure) {
      if (accountStatus(failure) === 401) await forget(signedIn)
      throw new Error(accountError(failure, true))
    }
  }, null)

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

  return { session, devices, ready, busy, error, login, refresh, revoke, signOut }
}
