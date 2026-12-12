import * as Haptics from 'expo-haptics'
import * as ImagePicker from 'expo-image-picker'
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Bot, TeamState } from '../../connection.ts'
import { editMentionDraft, mentionBots, mentionWireText, missingBotDirectory, readBotDirectory, type BotDirectory, type SelectedMention } from '../../team/mention-directory.ts'
import { BotMentionOptions, HighlightedBotInput, useBotMentions } from '../../ui/bot-mentions.tsx'
import { t } from '../../ui/i18n.ts'
import { ArrowUpIcon, ClockIcon, CloseIcon, PlusIcon, StopIcon } from '../../ui/icons.tsx'
import { radius, shadow, type as typeScale, type Palette } from '../../ui/tokens.ts'
import { addReference, chatDraft, keepChatDraft, type ConversationChoice, type MentionRange } from './conversation-references.ts'
import { ReferenceChips, ReferenceEntry, ReferencePicker, type LoadReferences } from './reference-picker.tsx'
import { CONVERSATION_INSET, CONVERSATION_WIDTH } from './layout.ts'
import { composerSendMode, type ChatSendMode, type ChatSendTarget } from './send-mode.ts'

// A photo ready to send: shown from `uri`, sent as base64 JPEG.
export interface Photo { uri: string; mediaType: string; data: string }

// Photos are made smaller on the phone before they go: the long side at most
// 2048 px as JPEG, which keeps one photo well under what the link carries in a
// message and is as much as the models look at.
const LONG_SIDE = 2048
async function prepare(asset: ImagePicker.ImagePickerAsset): Promise<Photo> {
  const long = Math.max(asset.width ?? 0, asset.height ?? 0)
  const resize = long > LONG_SIDE ? [{ resize: asset.width >= asset.height ? { width: LONG_SIDE } : { height: LONG_SIDE } }] : []
  const out = await manipulateAsync(asset.uri, resize, { compress: 0.82, format: SaveFormat.JPEG, base64: true })
  return { uri: out.uri, mediaType: 'image/jpeg', data: out.base64 ?? '' }
}

export function Composer({ draftKey, loadReferences, name, conversation, running, canStop, canAttach, bots, everyone, localName, sections, loadDirectory, sendTarget, onSend, onStop, p }: {
  draftKey: string; loadReferences?: LoadReferences
  name: string; conversation: boolean; running: boolean; canStop: boolean; canAttach: boolean
  bots: Bot[]; everyone: boolean; localName: string; sections: TeamState['sections']; loadDirectory?: () => Promise<unknown>
  sendTarget?: ChatSendTarget
  onSend: (text: string, photos: Photo[], references: ConversationChoice[], delivery?: ChatSendMode) => Promise<void>; onStop: () => void; p: Palette
}) {
  const [draft, setDraft] = useState(() => chatDraft(draftKey))
  useEffect(() => { keepChatDraft(draftKey, draft) }, [draftKey, draft])
  const [picker, setPicker] = useState<MentionRange | null>(null)
  useEffect(() => { if (!loadReferences) setPicker(null) }, [loadReferences])
  const text = draft.text
  const setText = (next: string, inserted?: SelectedMention) => setDraft(current => ({ ...editMentionDraft(current, next, inserted), references: current.references }))
  const [photos, setPhotos] = useState<Photo[]>([])
  const [preparing, setPreparing] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [directory, setDirectory] = useState<BotDirectory>()
  const [directoryStatus, setDirectoryStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  const read = useRef<{ request: () => Promise<unknown>; expires: number; value: Promise<BotDirectory> } | null>(null)
  const addresses = useMemo(() => {
    const options = mentionBots(bots, sections, localName, t('Ungrouped'), loadDirectory ? directory : undefined)
    return everyone ? [{ id: 'everyone', name: t('Everyone') }, ...options] : options
  }, [bots, sections, localName, directory, loadDirectory, everyone])
  const mentions = useBotMentions(text, setText, addresses, !focused)
  useEffect(() => {
    if (!mentions.searching || !loadDirectory) return
    let active = true
    if (!read.current || read.current.request !== loadDirectory || read.current.expires < Date.now()) {
      read.current = { request: loadDirectory, expires: Date.now() + 15_000, value: loadDirectory().then(readBotDirectory) }
      setDirectoryStatus('loading')
    }
    void read.current.value.then(value => {
      if (active) { setDirectory(value); setDirectoryStatus('idle') }
    }).catch((failure: unknown) => {
      if (!active) return
      setDirectory(undefined)
      setDirectoryStatus(missingBotDirectory(failure) ? 'idle' : 'failed')
    })
    return () => { active = false }
  }, [loadDirectory, mentions.searching])
  // Float above the home indicator (iOS) or the gesture bar (Android, drawn edge to
  // edge). The matching negative keyboardVerticalOffset in ChatView keeps the card
  // hugging the keyboard.
  const insets = useSafeAreaInsets()
  const bottom = Math.max(insets.bottom, 10)
  const commandWithRefs = draft.references.length > 0 && /^\/[\p{L}\p{N}_:-]+(?:\s|$)/u.test(text.trimStart())
  const ready = (text.trim() !== '' || photos.length > 0 || draft.references.length > 0) && !preparing && !commandWithRefs
  const delivery = composerSendMode(sendTarget, text, photos.length > 0)
  const showSendMode = ready && delivery !== undefined
  // The message shows in the chat at once; the composer is free for the next one.
  const send = (mode: ChatSendMode | undefined) => {
    if (!ready) return
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    const sending = photos
    mentions.close()
    setDraft({ text: '', selections: [], references: [] }); setPhotos([])
    void onSend(mentionWireText(draft).trim(), sending, draft.references, mode)
  }
  const pick = async () => {
    setPickError(null)
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 0, quality: 1, orderedSelection: true })
    if (result.canceled || result.assets.length === 0) return
    setPreparing(true)
    try {
      const ready = await Promise.all(result.assets.map(prepare))
      setPhotos(prev => [...prev, ...ready.filter(photo => photo.data !== '')])
    } catch (failure) {
      setPickError(failure instanceof Error ? failure.message : String(failure))
    } finally { setPreparing(false) }
  }
  const multi = text.includes('\n') || text.length > 80 || photos.length > 0
  const label = t('Message {name}', { name })
  const input = (
    <HighlightedBotInput {...mentions.inputProps} value={text} bots={bots} everyone={everyone} selected={draft.selections} p={p}
      placeholder={label} placeholderTextColor={conversation ? p.ink2 : p.ink3}
      accessibilityLabel={label} multiline onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); mentions.close() }}
      style={[styles.input, conversation ? styles.conversationInput : { paddingLeft: canAttach ? 2 : 6 }, { color: p.ink }]} />
  )
  const attach = canAttach ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t('Add photos')} onPress={() => void pick()} hitSlop={6}
      style={[styles.attach, conversation && [styles.conversationAttach, { backgroundColor: p.hover }]]}>
      <PlusIcon size={20} color={p.ink2} />
    </Pressable>
  ) : null
  const queue = showSendMode && delivery.mode === 'steer' ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t('Queue message')} testID="chat-compose-queue"
      onPress={() => send({ mode: 'queue' })} style={[styles.sendChoice, { backgroundColor: p.hover }]}>
      <ClockIcon size={16} color={p.ink2} /><Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Queue')}</Text>
    </Pressable>
  ) : null
  const primary = running && canStop && !ready && !commandWithRefs
    ? <Pressable accessibilityRole="button" accessibilityLabel={t('Stop')} onPress={onStop} hitSlop={6}
        style={[styles.send, { backgroundColor: p.accent }]}>
        <StopIcon size={14} />
      </Pressable>
    : <Pressable accessibilityRole="button" testID="chat-compose-send"
        accessibilityLabel={t(showSendMode ? delivery.mode === 'steer' ? 'Send to current turn' : 'Queue message' : 'Send')}
        disabled={!ready} onPress={() => send(delivery)} hitSlop={showSendMode ? 0 : 6}
        style={[showSendMode ? styles.sendChoice : styles.send, { backgroundColor: p.accent, opacity: ready ? 1 : 0.35 }]}>
        {showSendMode && delivery.mode === 'queue' ? <ClockIcon size={16} color={p.accentInk} /> : <ArrowUpIcon size={18} />}
        {showSendMode && <Text style={[typeScale.caption, { color: p.accentInk }]}>{t(delivery.mode === 'steer' ? 'Steer' : 'Queue')}</Text>}
      </Pressable>
  return (
    <View style={[conversation && styles.conversationSeat, { marginBottom: bottom }]}>
      {pickError !== null ? <Text style={[typeScale.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>{pickError}</Text> : null}
      <View style={[conversation ? styles.conversationCard : [styles.card, { borderRadius: multi ? radius.composerLong : radius.composer }],
        { backgroundColor: p.card, borderColor: conversation && focused ? p.accent : p.line2 }]}>
        {commandWithRefs && <Text accessibilityRole="alert" style={[typeScale.small, { color: p.ink2 }]}>
          {t('Remove references before sending a command.')}
        </Text>}
        {draft.references.length > 0 && <ReferenceChips references={draft.references} p={p}
          remove={choice => setDraft(current => ({ ...current, references: current.references.filter(item => item !== choice) }))} />}
        {mentions.query && loadReferences && <ReferenceEntry count={draft.references.length} p={p}
          open={() => setPicker(mentions.query)} />}
        {picker && loadReferences && <ReferencePicker initialQuery={text.slice(picker.start + 1, picker.end)}
          load={loadReferences} selected={draft.references} p={p}
          choose={choice => {
            setDraft(current => addReference(current, picker, choice))
            setPicker(null)
            mentions.placeCaret(picker.start)
          }}
          close={() => { setPicker(null); mentions.placeCaret(picker.end) }} />}
        <BotMentionOptions bots={mentions.options} choose={mentions.choose} />
        {mentions.searching && loadDirectory && directoryStatus === 'loading' && <Text accessibilityLiveRegion="polite" style={[typeScale.caption, { color: p.ink2 }]}>{t('Finding Bots on other computers…')}</Text>}
        {mentions.searching && loadDirectory && directoryStatus === 'failed' && <Text accessibilityLiveRegion="polite" style={[typeScale.caption, { color: p.ink2 }]}>{t('Could not load Bots on other computers.')}</Text>}
        {mentions.searching && loadDirectory && directory?.machines.some(machine => machine.error) && <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Unavailable computers: {names}', { names: directory.machines.filter(machine => machine.error).map(machine => machine.name || machine.id).join(', ') })}</Text>}
        {photos.length > 0 || preparing ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.photos} keyboardShouldPersistTaps="handled">
            {photos.map(photo => (
              <View key={photo.uri}>
                <Image source={{ uri: photo.uri }} style={[styles.photo, { backgroundColor: p.hover }]} />
                <Pressable accessibilityRole="button" accessibilityLabel={t('Remove')} hitSlop={8} onPress={() => setPhotos(prev => prev.filter(entry => entry !== photo))}
                  style={[styles.unpick, { backgroundColor: p.ink }]}>
                  <CloseIcon size={10} color={p.main} />
                </Pressable>
              </View>
            ))}
            {preparing ? <View style={[styles.photo, { backgroundColor: p.hover, alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color={p.ink3} /></View> : null}
          </ScrollView>
        ) : null}
        {conversation ? (
          <>
            {input}
            <View style={styles.actions}>{attach}{queue}{primary}</View>
          </>
        ) : <View style={styles.line}>{attach}{input}<View style={styles.actions}>{queue}{primary}</View></View>}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 12, paddingHorizontal: 7.5, paddingVertical: 7.5, borderWidth: 0.5, ...shadow(1) },
  conversationSeat: { alignSelf: 'center', width: '100%', maxWidth: CONVERSATION_WIDTH + 2 * CONVERSATION_INSET, paddingHorizontal: CONVERSATION_INSET },
  conversationCard: { minHeight: 96, justifyContent: 'space-between', padding: 10, gap: 8, borderWidth: 1, borderRadius: 20 },
  line: { flexDirection: 'row', alignItems: 'flex-end' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  photos: { gap: 8, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 8 },
  photo: { width: 64, height: 64, borderRadius: 12 },
  unpick: { position: 'absolute', top: -5, right: -5, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  attach: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  conversationAttach: { marginEnd: 'auto', borderRadius: 18 },
  input: { flex: 1, fontSize: 16, lineHeight: 22, paddingTop: 7, paddingBottom: 7, paddingRight: 6, maxHeight: 130 },
  conversationInput: { flex: 0, minHeight: 30, paddingHorizontal: 6, paddingTop: 4, paddingBottom: 4 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  sendChoice: { minHeight: 44, borderRadius: 22, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4 },
})
