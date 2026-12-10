import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { t } from '../../ui/i18n.ts'
import { CheckIcon, CloseIcon, PencilIcon, TrashIcon } from '../../ui/icons.tsx'
import { type, useTheme } from '../../ui/tokens.ts'
import type { ChatSendTarget } from './send-mode.ts'

interface QueuedMessage {
  id: string
  editable?: boolean
  source: { kind: string; rpcId?: string }
  content: { type: string; text?: string; attachment?: { name?: string } }[]
}

export interface ChatQueue extends ChatSendTarget {
  sessionId: string
  canSteer: boolean
  items: QueuedMessage[]
}

export type QueueUpdate =
  | { kind: 'read' }
  | { kind: 'edit'; content: { type: 'text'; text: string }[] }
  | { kind: 'remove' }

type QueueAction = QueueUpdate | { kind: 'steer' }
const actionErrors = {
  read: 'Could not open the queued message',
  edit: 'Could not edit the queued message',
  remove: 'Could not delete the queued message',
  steer: 'Could not send the queued message',
} as const

function preview(message: QueuedMessage) {
  if (message.source.kind === 'user-question-reply') return t('Queued answer')
  return message.content.map(block => {
    if (block.type === 'text') return block.text
    if (block.type === 'image') return t('Photo')
    if (block.type === 'file') return block.attachment?.name || t('File')
  }).filter(Boolean).join(' ')
}

function QueueButton({ label, testID, disabled, hint, onPress, children }: {
  label: string
  testID: string
  disabled: boolean
  hint?: string
  onPress: () => void
  children: ReactNode
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    accessibilityState={{ disabled }} disabled={disabled} testID={testID} onPress={onPress}
    style={[styles.action, disabled && styles.disabled]}>
    {children}
  </Pressable>
}

export function MessageQueue({ queue, writable, onSteer, onUpdate, refresh }: {
  queue: ChatQueue
  writable: boolean
  onSteer: (itemId: string) => Promise<unknown>
  onUpdate?: (itemId: string, action: QueueUpdate) => Promise<unknown>
  refresh: () => Promise<void>
}) {
  const { p } = useTheme()
  const [busy, setBusy] = useState<{ id: string; kind: QueueAction['kind'] } | null>(null)
  const pending = useRef(false)
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null)
  const canUpdate = writable && onUpdate !== undefined
  const canSteer = writable && queue.canSteer && queue.running
  const editing = draft && canUpdate && queue.items.some(item => item.id === draft.id && item.editable)
    ? draft : null
  useEffect(() => {
    if (draft && !editing) setDraft(null)
  }, [draft, editing])

  const apply = async (item: QueuedMessage, action: QueueAction) => {
    const { id } = item
    if (pending.current || !writable) return
    if (action.kind === 'steer' && !canSteer) return
    if ((action.kind === 'read' || action.kind === 'edit') && !item.editable) return
    pending.current = true
    setBusy({ id, kind: action.kind })
    setFailure(null)
    let needsRefresh = action.kind !== 'read'
    try {
      if (action.kind === 'steer') {
        await onSteer(id)
      } else if (onUpdate !== undefined) {
        const result = await onUpdate(id, action)
        if (action.kind === 'read') {
          if (typeof result !== 'object' || result === null || !('text' in result) || typeof result.text !== 'string') {
            throw new Error(t(actionErrors.read))
          }
          setDraft({ id, text: result.text })
        } else if (action.kind === 'edit') {
          setDraft(null)
        }
      }
    } catch (error) {
      needsRefresh = true
      // A claimed row or a turn that just ended settles on the next host read.
      const code = (error as { code?: string })?.code
      if (code === 'session/queue-item-not-found') {
        setDraft(current => current?.id === id ? null : current)
      } else if (code !== 'session/steer-unavailable') {
        setFailure({ id, message: action.kind === 'steer' && error instanceof Error ? error.message : t(actionErrors[action.kind]) })
      }
    } finally {
      try {
        if (needsRefresh) await refresh()
      } finally {
        pending.current = false
        setBusy(null)
      }
    }
  }

  const disabled = busy !== null || editing !== null
  return <View testID="chat-queue" style={[styles.panel, { backgroundColor: p.card, borderColor: p.line2 }]}>
    <Text accessibilityRole="header" style={[type.caption, { color: p.ink2 }]}>{t('Message queue')} · {queue.items.length}</Text>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
      {queue.items.map(item => (
        <View key={item.id} testID="chat-queue-row" style={styles.row}>
          {editing?.id === item.id ? <>
            <TextInput autoFocus multiline scrollEnabled underlineColorAndroid="transparent"
              editable={busy === null} testID="chat-queue-edit-input"
              accessibilityLabel={t('Edit queued message')} value={editing.text}
              onChangeText={text => setDraft({ id: item.id, text })}
              style={[type.small, styles.input, { color: p.ink, borderColor: p.line2 }]} />
            <QueueButton label={t('Save queued message')} testID="chat-queue-save"
              disabled={busy !== null || editing.text.trim() === ''}
              onPress={() => void apply(item, { kind: 'edit', content: [{ type: 'text', text: editing.text }] })}>
              <CheckIcon size={18} />
            </QueueButton>
            <QueueButton label={t('Cancel editing')} testID="chat-queue-cancel" disabled={busy !== null}
              onPress={() => { setDraft(null); setFailure(null) }}>
              <CloseIcon color={p.ink2} />
            </QueueButton>
          </> : <>
            <Text numberOfLines={2} style={[type.small, styles.preview, { color: p.ink }]}>{preview(item)}</Text>
            {canUpdate ? <>
              {item.source.kind !== 'user-question-reply' ? <QueueButton label={t('Edit queued message')} testID="chat-queue-edit"
                disabled={disabled || !item.editable} hint={item.editable ? undefined : t('Only text messages can be edited.')}
                onPress={() => void apply(item, { kind: 'read' })}>
                {busy?.id === item.id && busy.kind === 'read' ? <ActivityIndicator size="small" color={p.accent} /> : <PencilIcon />}
              </QueueButton> : null}
              <QueueButton label={t('Delete queued message')} testID="chat-queue-remove" disabled={disabled}
                onPress={() => void apply(item, { kind: 'remove' })}>
                <TrashIcon />
              </QueueButton>
            </> : null}
            {canSteer ? <QueueButton label={t('Send now')} testID="chat-queue-send-now" disabled={disabled}
              onPress={() => void apply(item, { kind: 'steer' })}>
              <Text style={[type.small, { color: p.accent }]}>{t(busy?.id === item.id && busy.kind === 'steer' ? 'Sending…' : 'Send now')}</Text>
            </QueueButton> : null}
          </>}
        </View>
      ))}
    </ScrollView>
    {queue.running && !queue.canSteer && writable ? <Text style={[type.caption, { color: p.ink2 }]}>
      {t('This Bot will read queued messages on its next turn.')}
    </Text> : null}
    {writable && !onUpdate ? <Text style={[type.caption, { color: p.ink2 }]}>
      {t('Update the Godbot host to edit or remove queued messages.')}
    </Text> : null}
    {failure && queue.items.some(item => item.id === failure.id) ?
      <Text accessibilityRole="alert" style={[type.caption, { color: p.danger }]}>{failure.message}</Text> : null}
  </View>
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: 12, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  list: { maxHeight: 136, flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  preview: { flex: 1 },
  input: { flex: 1, minHeight: 44, maxHeight: 112, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6 },
  action: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  disabled: { opacity: 0.45 },
})
