import { CameraView, useCameraPermissions } from 'expo-camera'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
// Modified for Godbot. See NOTICE.
import { identityFingerprint, type RpcClient } from '../../godbot/link/index.ts'
import { machineHello, type SavedMachine } from '../machine/model.ts'
import { openLink } from '../connection.ts'
import { linkManager } from '../team/link.ts'
import { addComputer, rememberMachine, type PhoneIdentity, type SavedComputer } from '../store.ts'
import { errorText } from '../team/link.ts'
import { previewPairing, type PairingPreview } from '../team/pairing-link.ts'
import { t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'

export function Pair({ identity, offer, machineEntry = false, accountName, onAccount, onPaired, onMachine, onMachines, onTransfers, onCancel }: {
  identity: PhoneIdentity; offer?: string | null; machineEntry?: boolean; accountName?: string; onAccount: () => void
  onPaired: (computer: SavedComputer) => void; onCancel?: () => void; onMachine: (machine: SavedMachine) => void; onMachines?: () => void; onTransfers: () => void
}) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A pairing link opened from outside the app (a web page, another app) waits for the
  // person to confirm the computer and its Server: nothing is sent before that.
  const [confirm, setConfirm] = useState<PairingPreview | null>(null)
  const busyRef = useRef(false)
  // The relay keeps one connection per phone: "Keep connected in background" lets go of its
  // link while this screen pairs, and takes it back after.
  useEffect(() => linkManager.pause(), [])

  const connecting = useRef<RpcClient | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; void connecting.current?.close() } }, [])

  const pair = useCallback(async (preview: PairingPreview) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError(null)
    try {
      const offer = preview.offer
      const client = await openLink(offer, identity, offer.code, attempt => { connecting.current = attempt })
      if (!mounted.current) return
      if (preview.kind === 'machine') {
        const hello = await machineHello(client)
        await client.close()
        if (mounted.current) onMachine(await rememberMachine(offer, hello))
      } else {
        await client.close()
        if (mounted.current) onPaired(await addComputer(offer))
      }
    } catch (failure) {
      const code = String((failure as { code?: unknown })?.code ?? '')
      setError(preview.kind === 'machine' && ['NOT_PAIRED','PAIRING_REJECTED','INVALID_CODE','EXPIRED_CODE'].includes(code)
        ? 'Get a new pairing offer from the device.' : errorText(failure))
    }
    finally { await connecting.current?.close().catch(() => {}); connecting.current = null; busyRef.current = false; if (mounted.current) setBusy(false) }
  }, [identity, onPaired, onMachine])

  useEffect(() => {
    if (offer === null || offer === undefined) return
    setLink(offer)
    try {
      setConfirm(previewPairing(offer))
      setError(null)
    } catch (failure) {
      setConfirm(null)
      setError(errorText(failure))
    }
  }, [offer])

  function review(uri:string) {
    try {
      const preview = previewPairing(uri, machineEntry)
      if (preview.kind === 'team') { void pair(preview); return }
      setLink(uri); setError(null); setConfirm(preview)
    } catch(error){ setError(errorText(error)) }
  }
  if (confirm !== null) {
    const devicePairing = confirm.kind === 'machine'
    return (
      <View style={[styles.center, { flex: 1, backgroundColor: p.main, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <Text style={[typeScale.largeTitle, { color: p.ink, textAlign: 'center' }]}>{t(devicePairing ? 'Pair with this device?' : 'Pair with this computer?')}</Text>
        <View style={[styles.offer, { backgroundColor: p.card, borderColor: p.line }]}>
          <Text style={[typeScale.small, { color: p.ink3 }]}>{t(devicePairing ? 'Device' : 'Computer')}</Text>
          <Text style={[typeScale.settingsRow, { color: p.ink, marginBottom: 10 }]} accessibilityLabel="pair-computer-name">{confirm.name || '—'}</Text>
          <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Server')}</Text>
          <Text style={[typeScale.settingsRow, { color: p.ink }]} accessibilityLabel="pair-server">{confirm.server}</Text>
          {devicePairing ? <Text style={{color:p.ink2,marginTop:12}}>{t('Host fingerprint')} · {identityFingerprint(confirm.offer.hostKey)}</Text> : null}
        </View>
        <Text style={[typeScale.small, { color: p.ink2, marginTop: 12, textAlign: 'center' }]}>{t(devicePairing ? 'Only pair with a device you set up yourself.' : 'Only pair with a computer you set up yourself.')}</Text>
        <View style={[styles.pairRow, { justifyContent: 'center', marginTop: 20 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Cancel')} disabled={busy} onPress={() => { setConfirm(null); setLink(''); onCancel?.() }}
            style={[styles.button, { backgroundColor: p.hover, opacity: busy ? 0.35 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Cancel')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Pair')} disabled={busy} onPress={() => { void pair(confirm); setConfirm(null) }}
            style={[styles.button, { backgroundColor: p.accent, opacity: busy ? 0.35 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Pair')}</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: p.main }}>
      <ScrollView contentContainerStyle={[styles.center, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
        <Text style={[typeScale.largeTitle, { color: p.ink, textAlign: 'center' }]}>{t(machineEntry ? 'Pair a remote device' : 'Connect to Godbot')}</Text>
        {!machineEntry && <Pressable accessibilityRole="button" onPress={onAccount} disabled={busy}
          style={[styles.button, { backgroundColor: p.accent, marginTop: 16 }]}>
          <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t(accountName ? 'Relay account' : 'Sign in to relay account')}</Text>
        </Pressable>}
        <Text style={[typeScale.settingsRow, { color: p.ink2, marginTop: 12, textAlign: 'center' }]}>{t(machineEntry
          ? 'On your Mac or Linux device, open Godbot Computer Host and create a pairing offer. Scan its QR code or paste its link here.'
          : 'To scan a QR code, open Godbot on your computer and go to Settings → Phone.')}</Text>
        <View style={[styles.camera, { backgroundColor: p.sidebar, borderColor: p.line }]}>
          {permission?.granted
            ? <CameraView style={StyleSheet.absoluteFill} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={busy ? undefined : ({ data }) => review(data)} />
            : <Pressable accessibilityRole="button" onPress={() => void requestPermission()} style={[styles.button, { backgroundColor: p.accent }]}>
                <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Use the camera')}</Text>
              </Pressable>}
        </View>
        <Text style={[typeScale.settingsRow, { color: p.ink2, marginTop: 16, textAlign: 'center' }]}>{t('No camera? Paste the pairing link.')}</Text>
        <View style={styles.pairRow}>
          <TextInput value={link} onChangeText={setLink} placeholder={machineEntry ? 'godbot://computer-pair?…' : 'godbot://pair?…'} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false}
            returnKeyType="go" onSubmitEditing={() => { if (link.trim() !== '') review(link) }}
            style={[styles.input, { color: p.ink, backgroundColor: p.hover }]} accessibilityLabel={t('Pairing link')} />
          <Pressable accessibilityRole="button" disabled={busy || link.trim() === ''} onPress={() => review(link)}
            style={[styles.button, { backgroundColor: p.accent, opacity: busy || link.trim() === '' ? 0.35 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Pair')}</Text>
          </Pressable>
        </View>
        {busy ? <ActivityIndicator style={{ marginTop: 20 }} color={p.accent} /> : null}
        {error ? <Text style={[typeScale.settingsRow, { color: p.danger, marginTop: 12, textAlign: 'center' }]} accessibilityRole="alert">{t(error)}</Text> : null}
        {!machineEntry && onMachines && <Pressable accessibilityRole="button" onPress={onMachines} disabled={busy} style={{minHeight:48,justifyContent:"center"}}><Text style={{color:p.accent}}>{t('Remote Access')}</Text></Pressable>}
        {!machineEntry && <Pressable accessibilityRole="button" onPress={onTransfers} disabled={busy} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: p.accent }}>{t('File Transfer')}</Text>
        </Pressable>}
        {onCancel !== undefined ? (
          <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8} style={{ marginTop: 20, minHeight: 44, justifyContent: 'center' }}>
            <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Cancel')}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  camera: { marginTop: 20, width: 260, height: 260, maxWidth: '100%', borderRadius: radius.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  pairRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, alignSelf: 'stretch' },
  input: { flex: 1, minHeight: 44, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  button: { minHeight: 44, borderRadius: radius.pill, paddingHorizontal: 18, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  offer: { marginTop: 20, alignSelf: 'stretch', borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
})
