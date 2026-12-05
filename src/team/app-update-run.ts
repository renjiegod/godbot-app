// Godbot: checking for, downloading and installing a new APK of this app.
import Constants from 'expo-constants'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { GodbotNative, type NativeAppUpdateDownload } from '../../modules/godbot-native/index.ts'
import { t } from '../ui/i18n.ts'
import { isNewer, manifestUrl, parseManifest, type AppManifest } from './app-update.ts'

export type AppUpdateDownload = Omit<NativeAppUpdateDownload, 'manifestJson'> & { manifest: AppManifest }

export const currentVersionCode = (): number => Number(Constants.expoConfig?.android?.versionCode ?? 0)
export const currentVersionName = (): string => String(Constants.expoConfig?.version ?? '')

export async function checkAppUpdate(server: string, signal: AbortSignal): Promise<{ manifest: AppManifest; newer: boolean }> {
  const url = manifestUrl(server)
  if (url === null) throw new Error(t('This Server address has no update page.'))
  let response: Response
  try {
    response = await fetch(url, { headers: { accept: 'application/json' }, signal })
  } catch {
    throw new Error(t('Could not reach the Server to check for updates.'))
  }
  if (response.status === 404) throw new Error(t('This Server offers no app updates.'))
  if (!response.ok) throw new Error(t('The Server answered {status} to the update check.', { status: response.status }))
  const manifest = parseManifest(await response.json(), url)
  return { manifest, newer: isNewer(manifest, currentVersionCode()) }
}

function readDownload(): AppUpdateDownload | null {
  const download = GodbotNative?.appUpdateDownload()
  if (download == null) return null
  const { manifestJson, ...progress } = download
  const manifest = parseManifest(JSON.parse(manifestJson), '')
  if (isNewer(manifest, currentVersionCode())) return { ...progress, manifest }
  GodbotNative?.removeAppUpdateDownload(progress.id)
  return null
}

// Only poll the system while About is visible. The transfer runs without this screen or JS.
export function useAppUpdateDownload(focused: boolean) {
  const [download, setDownload] = useState<AppUpdateDownload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  const [bytesPerSecond, setBytesPerSecond] = useState(0)
  const [verifying, setVerifying] = useState(false)
  const activeInstall = useRef(false)
  const autoInstall = useRef<number | null>(null)
  const lastSample = useRef<{ id: number; bytesWritten: number; time: number } | null>(null)
  const isFocused = useRef(focused)
  useLayoutEffect(() => {
    isFocused.current = focused
    return () => { isFocused.current = false }
  }, [focused])

  const refresh = useCallback(() => {
    try {
      const next = readDownload()
      const previous = lastSample.current
      const time = performance.now()
      if (next?.status === 'downloading' && previous?.id === next.id && time > previous.time) {
        setBytesPerSecond(Math.max(0, (next.bytesWritten - previous.bytesWritten) * 1000 / (time - previous.time)))
      } else {
        setBytesPerSecond(0)
      }
      lastSample.current = next && { id: next.id, bytesWritten: next.bytesWritten, time }
      setDownload(next)
    } catch {
      setError(t('Could not read the update download. Try again.'))
    }
  }, [])

  const inProgress = download?.status === 'downloading' || download?.status === 'waiting'
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        autoInstall.current = null
        lastSample.current = null
      }
      setForeground(state === 'active')
    })
    return () => subscription.remove()
  }, [])
  useEffect(() => {
    if (!focused || !foreground) {
      autoInstall.current = null
      lastSample.current = null
      return
    }
    refresh()
    if (inProgress) {
      const timer = setInterval(refresh, 1250)
      return () => clearInterval(timer)
    }
  }, [focused, foreground, inProgress, refresh])

  const start = (manifest: AppManifest) => {
    if (activeInstall.current) return
    if (GodbotNative === null) {
      setError(t('Updates install only on Android.'))
      return
    }
    setError(null)
    try {
      autoInstall.current = GodbotNative.startAppUpdateDownload(manifest.url, JSON.stringify(manifest))
      refresh()
    } catch {
      setError(t('Could not start the update download. Try again.'))
    }
  }

  const install = useCallback(async (ready: AppUpdateDownload) => {
    const native = GodbotNative
    const canPresent = () => isFocused.current && AppState.currentState === 'active'
    if (native === null || activeInstall.current || !canPresent()) return
    setError(null)
    activeInstall.current = true
    setVerifying(true)
    try {
      if (!native.canInstallPackages()) {
        native.openInstallPermission()
        setError(t('Allow Godbot to install apps, then try again.'))
        return
      }
      if (!await native.prepareAppUpdate(ready.id, ready.manifest.size, ready.manifest.sha256)) {
        native.removeAppUpdateDownload(ready.id)
        setError(t('The download does not match the update information. Try again.'))
        return
      }
      if (!canPresent()) return
      const opened = await native.openAppUpdateInstaller(ready.id)
      if (!opened && canPresent()) {
        setError(t('Could not open the update installer. Try again.'))
      }
    } catch {
      setError(t('Could not open the update installer. Try again.'))
    } finally {
      activeInstall.current = false
      setVerifying(false)
      if (canPresent()) refresh()
    }
  }, [refresh])

  useEffect(() => {
    if (!focused || !foreground || download?.status !== 'ready' || download.id !== autoInstall.current) return
    autoInstall.current = null
    void install(download)
  }, [download, focused, foreground, install])

  const clearError = () => {
    setError(null)
    refresh()
  }
  return { download, inProgress, bytesPerSecond, verifying, error, clearError, start, install }
}
