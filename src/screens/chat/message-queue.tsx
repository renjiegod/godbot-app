import { useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { t } from '../../ui/i18n.ts'
import { type, useTheme } from '../../ui/tokens.ts'

interface QueuedMessage {
  id: string
  source: { kind: string; rpcId?: string }
  content: { type: string; text?: string; attachment?: { name?: string } }[]
}

export interface ChatQueue {
  sessionId: string
  running: boolean
  canSteer: boolean
  items: QueuedMessage[]
}

function preview(message: QueuedMessage) {
  if (message.source.kind === 'user-question-reply') return t('Queued answer')
  return message.content.map(block => {
    if (block.type === 'text') return block.text
    if (block.type === 'image') return t('Photo')
    if (block.type === 'file') return block.attachment?.name || t('File')
  }).filter(Boolean).join(' ')
}

export function MessageQueue({ queue, writable, onSteer, refresh }: {
  queue: ChatQueue
  writable: boolean
  onSteer: (itemId: string) => Promise<unknown>
  refresh: () => void
}) {
  const { p } = useTheme()
  const [busy, setBusy] = useState<string | null>(null)
  const pending = useRef(false)
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
  const sendNow = async (id: string) => {
    if (!writable || !queue.canSteer || !queue.running || pending.current) return
    pending.current = true
    setBusy(id)
    setFailure(null)
    try {
      await onSteer(id)
    } catch (error) {
      // A claimed row or a turn that just ended settles on the next host read.
      const code = (error as { code?: string })?.code
      if (code !== 'session/queue-item-not-found' && code !== 'session/steer-unavailable') {
        setFailure({ id, message: error instanceof Error ? error.message : t('Could not send the queued message') })
      }
    } finally {
      refresh()
      pending.current = false
      setBusy(null)
    }
  }

  return <View testID="chat-queue" style={[styles.panel, { backgroundColor: p.card, borderColor: p.line2 }]}>
    <Text accessibilityRole="header" style={[type.caption, { color: p.ink2 }]}>{t('Message queue')} · {queue.items.length}</Text>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
      {queue.items.map(item => <View key={item.id} style={styles.row}>
        <Text numberOfLines={2} style={[type.small, styles.preview, { color: p.ink }]}>{preview(item)}</Text>
        {writable && queue.canSteer && queue.running ? <Pressable accessibilityRole="button" accessibilityLabel={t('Send now')}
          testID="chat-queue-send-now" disabled={busy !== null} accessibilityState={{ disabled: busy !== null }}
          onPress={() => void sendNow(item.id)} style={styles.action}>
          <Text style={[type.small, { color: busy !== null ? p.ink2 : p.accent }]}>{t(busy === item.id ? 'Sending…' : 'Send now')}</Text>
        </Pressable> : null}
      </View>)}
    </ScrollView>
    {queue.running && !queue.canSteer && writable ? <Text style={[type.caption, { color: p.ink2 }]}>
      {t('This Bot will read queued messages on its next turn.')}
    </Text> : null}
    {failure && queue.items.some(item => item.id === failure.id) ?
      <Text accessibilityRole="alert" style={[type.caption, { color: p.danger }]}>{failure.message}</Text> : null}
  </View>
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: 12, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  list: { maxHeight: 136, flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  preview: { flex: 1 },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
})
