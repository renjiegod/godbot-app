import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import { checkAppUpdate } from './app-update-run.ts'
import type { AppManifest } from './app-update.ts'

export type AppUpdateCheck =
  | { status: 'idle' | 'current' }
  | { status: 'newer'; manifest: AppManifest }
  | { status: 'error'; error: string }

const idle: AppUpdateCheck = { status: 'idle' }
const Context = createContext<{ result: AppUpdateCheck; checking: boolean; check?: () => void }>({
  result: idle, checking: false,
})

export const useAppUpdate = () => useContext(Context)

// The drawer and About share one check for the active relay.
export function AppUpdateProvider({ server, children }: { server?: string; children: ReactNode }) {
  const [result, setResult] = useState<AppUpdateCheck>(idle)
  const [checking, setChecking] = useState(false)
  const pending = useRef<AbortController | null>(null)

  const check = useCallback(() => {
    if (server === undefined || pending.current !== null) return
    const request = new AbortController()
    pending.current = request
    setChecking(true)
    const timeout = setTimeout(() => request.abort(), 12_000)
    void checkAppUpdate(server, request.signal).then(
      ({ manifest, newer }) => {
        if (pending.current === request) setResult(newer ? { status: 'newer', manifest } : { status: 'current' })
      },
      (cause: unknown) => {
        if (pending.current === request) setResult({ status: 'error', error: cause instanceof Error ? cause.message : String(cause) })
      },
    ).finally(() => {
      clearTimeout(timeout)
      if (pending.current === request) {
        pending.current = null
        setChecking(false)
      }
    })
  }, [server])

  useEffect(() => {
    if (server === undefined) return
    check()
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') check() })
    return () => {
      subscription.remove()
      const request = pending.current
      pending.current = null
      request?.abort()
    }
  }, [check, server])

  const value = useMemo(() => ({ result, checking, check: server === undefined ? undefined : check }), [result, checking, check, server])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
