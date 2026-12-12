import { useEffect, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CheckIcon, ChatsIcon, CloseIcon, SearchIcon } from '../../ui/icons.tsx'
import { messageClock, t } from '../../ui/i18n.ts'
import { type as font, type Palette } from '../../ui/tokens.ts'
import { MAX_REFERENCES, missingReferenceSearch, referenceResults, sameReference, type ConversationChoice, type ReferenceCursor, type ReferenceResults } from './conversation-references.ts'

export type LoadReferences = (query: string, before?: ReferenceCursor) => Promise<unknown>

export function ReferencePicker({ initialQuery, load, selected, choose, close, p }: {
  initialQuery: string; load: LoadReferences; selected: ConversationChoice[]
  choose: (choice: ConversationChoice) => void; close: () => void; p: Palette
}) {
  const insets = useSafeAreaInsets()
  const [query, setQuery] = useState(() => Array.from(initialQuery).slice(0, 128).join(''))
  const [pages, setPages] = useState<ReferenceCursor[]>([])
  const before = pages.at(-1)
  const [attempt, retry] = useState(0)
  const [response, setResponse] = useState<{ term: string; page?: ReferenceResults; error?: string }>()
  const term = query.trim()
  const changeQuery = (text: string) => {
    if (text.trim() !== term) { setPages([]); setResponse(undefined) }
    setQuery(text)
  }
  const changePage = (cursors: ReferenceCursor[]) => {
    setResponse(undefined)
    setPages(cursors)
  }
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      void load(term, before).then(referenceResults).then(page => {
        if (current) setResponse({ term, page })
      }).catch(failure => {
        if (current) setResponse({ term, error: t(missingReferenceSearch(failure)
          ? 'Update Godbot on the computer to reference conversations.' : 'Could not load conversations.') })
      })
    }, term && !before ? 220 : 0)
    return () => { current = false; clearTimeout(timer) }
  }, [term, before, load, attempt])
  const result = response?.term === term ? response : undefined
  const hint = t('Only recent visible messages will be shared with this Bot.')
  const next = result?.page?.next
  return (
    <Modal animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={[styles.sheet, {
        paddingTop: insets.top + 6, backgroundColor: p.card,
      }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[font.headerTitle, { color: p.ink, flex: 1 }]}>{t('Reference a conversation')}</Text>
          <Pressable accessibilityRole="button" onPress={close} style={styles.control}>
            <Text style={[font.settingsRow, { color: p.accent }]}>{t('Cancel')}</Text>
          </Pressable>
        </View>
        <View style={[styles.search, { backgroundColor: p.hover }]}>
          <SearchIcon size={18} color={p.ink2} />
          <TextInput autoFocus value={query} onChangeText={changeQuery} maxLength={128} autoCorrect={false}
            autoCapitalize="none" returnKeyType="search" style={[font.settingsRow, styles.field, { color: p.ink }]}
            placeholderTextColor={p.ink2} testID="chat-reference-search" accessibilityLabel={t('Bot name or conversation title')}
            placeholder={t('Bot name or conversation title')} />
          {!!query && <Pressable accessibilityRole="button" accessibilityLabel={t('Clear')} style={styles.control} onPress={() => changeQuery('')}>
            <CloseIcon size={18} color={p.ink2} />
          </Pressable>}
        </View>
        <Text style={[font.small, { color: p.ink2 }]}>{hint}</Text>
        {(before || next) && <View style={styles.pager}>
          <Pressable accessibilityRole="button" testID="chat-reference-previous" disabled={!before} style={styles.control}
            onPress={() => changePage(pages.slice(0, -1))}>
            <Text style={[font.small, { color: before ? p.accent : p.ink3 }]}>{t('Previous page')}</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={[font.caption, { color: p.ink2 }]}>{t('Page {page}', { page: pages.length + 1 })}</Text>
          <Pressable accessibilityRole="button" testID="chat-reference-next" disabled={!next} style={styles.control}
            onPress={() => next && changePage([...pages, next])}>
            <Text style={[font.small, { color: next ? p.accent : p.ink3 }]}>{t('Next page')}</Text>
          </Pressable>
        </View>}
        {!result ? <ActivityIndicator color={p.accent} /> : result.error ?
          <View style={styles.center}>
            <Text accessibilityRole="alert" style={[font.rowPreview, { color: p.ink2 }]}>{result.error}</Text>
            <Pressable accessibilityRole="button" style={styles.control} onPress={() => { setResponse(undefined); retry(n => n + 1) }}>
              <Text style={[font.settingsRow, { color: p.accent }]}>{t('Retry')}</Text>
            </Pressable>
          </View> :
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            style={{ marginBottom: Math.max(insets.bottom, 10) }}>
            <Text accessibilityLiveRegion="polite" style={[font.caption, styles.caption, { color: p.ink2 }]}>
              {!result.page?.items.length ? t(term ? 'No matching conversations' : 'No conversations available')
                : t('Recent conversations')}
            </Text>
            {result.page?.items.map(item => {
              const picked = selected.some(ref => sameReference(ref, item))
              const title = item.title || t('Untitled conversation')
              return <Pressable key={JSON.stringify([item.botId, item.conversationId])}
                accessibilityRole="button" accessibilityState={{ selected: picked, disabled: picked }}
                accessibilityLabel={[item.botName, title, item.conversationId.slice(-6), messageClock(item.updatedAt)].join(', ')}
                disabled={picked} onPress={() => choose(item)} testID="chat-reference-row"
                style={({ pressed }) => [styles.row, { backgroundColor: pressed || picked ? p.conversationUser : p.card }]}>
                {picked ? <CheckIcon size={20} color={p.accent} /> : <ChatsIcon size={20} color={p.ink2} />}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={[font.rowName, { color: p.ink }]}>{title}</Text>
                  <View style={styles.metadata}>
                    <Text numberOfLines={1} style={[font.small, { color: p.accent, flexShrink: 1 }]}>{item.botName}</Text>
                    <Text style={[font.caption, { color: p.ink2 }]}>{item.conversationId.slice(-6)}</Text>
                    {item.updatedAt > 0 && <Text numberOfLines={1} style={[font.caption, { color: p.ink2 }]}>{messageClock(item.updatedAt)}</Text>}
                  </View>
                </View>
              </Pressable>
            })}
          </ScrollView>}
      </KeyboardAvoidingView>
    </Modal>
  )
}

export function ReferenceChips({ references, remove, p }: {
  references: ConversationChoice[]; remove: (choice: ConversationChoice) => void; p: Palette
}) {
  return <ScrollView horizontal keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}
    contentContainerStyle={styles.chips} accessibilityLabel={t('Selected conversations')}>
    {references.map(item => {
      const duplicate = references.some(other => item !== other && other.botName === item.botName && other.title === item.title)
      const label = (duplicate ? item.conversationId.slice(-6) + ' · ' : '') + item.botName + ' · ' + (item.title || t('Untitled conversation'))
      return <Pressable key={JSON.stringify([item.botId, item.conversationId])} accessibilityRole="button"
        testID="chat-reference-remove" accessibilityLabel={t('Remove reference to {name}', { name: label })}
        onPress={() => remove(item)} style={[styles.chip, { backgroundColor: p.conversationUser }]}>
        <ChatsIcon size={16} color={p.accent} />
        <Text numberOfLines={1} style={[font.small, { flexShrink: 1, color: p.ink }]}>{label}</Text>
        <CloseIcon size={16} color={p.ink2} />
      </Pressable>
    })}
  </ScrollView>
}

export function ReferenceEntry({ count, open, p }: { count: number; open: () => void; p: Palette }) {
  return <View style={styles.tabs}>
    <Text style={[font.small, { color: p.ink2, flex: 1 }]}>{t('Bots')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Conversations')} testID="chat-reference-open"
      disabled={count >= MAX_REFERENCES} onPress={open} style={[styles.tab, { backgroundColor: p.conversationUser, opacity: count >= MAX_REFERENCES ? 0.5 : 1 }]}>
      <ChatsIcon size={16} color={p.accent} />
      <Text style={[font.small, { color: p.accent }]}>{t('Conversations')} {count}/{MAX_REFERENCES}</Text>
    </Pressable>
  </View>
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, marginBottom: 4 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 12 },
  sheet: { flex: 1, paddingHorizontal: 16, gap: 10 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  center: { alignItems: 'center', paddingVertical: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  control: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, borderRadius: 12 },
  field: { flex: 1, minHeight: 46 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 12 },
  caption: { paddingVertical: 6, fontWeight: '600' },
  metadata: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 },
  chips: { paddingVertical: 4, gap: 6 },
  chip: { maxWidth: 260, minHeight: 40, paddingHorizontal: 10, gap: 6, borderRadius: 12, flexDirection: 'row', alignItems: 'center' },
})
