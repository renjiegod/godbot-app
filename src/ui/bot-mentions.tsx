import { useRef, useState, type ComponentRef, type Ref } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { mentionSpans } from '../../godbot/shared/mentions.js'
import { chooseCommentAddress } from '../../godbot/shared/work-board-discussion-format.js'
import type { Bot } from '../connection.ts'
import { mentionAddress, mentionGroups, mentionQuery, type MentionBot, type SelectedMention } from '../team/mention-directory.ts'
import { t } from './i18n.ts'
import { BotMark } from './marks.tsx'
import { type as typeScale, useTheme, type Palette } from './tokens.ts'

type Selection = { start: number; end: number }
type Input = ComponentRef<typeof TextInput>
const origin = { start: 0, end: 0 }
const empty: MentionBot[] = []

export function useBotMentions(text: string, setText: (value: string, inserted?: SelectedMention) => void, bots: MentionBot[], disabled = false, maxLength = Infinity) {
  const input = useRef<Input>(null)
  const [menu, setMenu] = useState<'typing' | 'button' | null>(null)
  const [selection, setSelection] = useState<Selection>(origin)
  const [placement, setPlacement] = useState<Selection>()
  const address = menu && selection.start === selection.end ? mentionAddress(text, selection.start, bots) : null
  const options: MentionBot[] = disabled ? empty : menu === 'button' ? bots : address?.options ?? empty

  function placeCaret(cursor: number) {
    const position = { start: cursor, end: cursor }
    setSelection(position)
    setPlacement(position)
    setMenu(null)
    requestAnimationFrame(() => input.current?.focus())
  }

  function choose(bot: MentionBot) {
    const range = address ?? selection
    const before = text.slice(0, range.start)
    const prefix = !address && /[\p{L}\p{N}_./\\@]$/u.test(before) ? ' ' : ''
    const label = bot.label ?? bot.name
    const next = chooseCommentAddress(text, range, { name: label })
    if (next.body.length + prefix.length > maxLength) return
    const cursor = next.cursor + prefix.length
    const inserted = bot.target ? { start: range.start + prefix.length, end: cursor - 1, label, target: bot.target } : undefined
    setText(before + prefix + next.body.slice(range.start), inserted)
    placeCaret(cursor)
  }

  const query = !disabled && menu === 'typing' && selection.start === selection.end ? mentionQuery(text, selection.start) : null
  return {
    options, choose, placeCaret, query,
    searching: query !== null,
    toggle: () => setMenu(menu === 'button' ? null : 'button'),
    close: () => setMenu(null),
    inputProps: {
      ref: input,
      selection: placement,
      onSelectionChange: (event: Parameters<NonNullable<TextInputProps['onSelectionChange']>>[0]) => {
        const next = event.nativeEvent.selection
        setSelection(next)
        if (next.start === placement?.start && next.end === placement.end) setPlacement(undefined)
      },
      onChangeText: (value: string) => {
        setPlacement(undefined)
        setText(value)
        setMenu('typing')
      },
    },
  }
}

export function HighlightedBotInput({ value, bots, everyone, selected = [], p, ref, ...inputProps }:
  Omit<TextInputProps, 'value' | 'defaultValue' | 'children'> & {
    value: string; bots: MentionBot[]; everyone: boolean; selected?: SelectedMention[]; p: Palette; ref: Ref<Input>
  }) {
  const local = mentionSpans(value, bots).filter(span => (span.bot || everyone) && !selected.some(remote => remote.start < span.end && span.start < remote.end))
  const spans = [...local, ...selected].sort((a, b) => a.start - b.start)
  let cursor = 0
  const runs = spans.map(span => {
    const before = value.slice(cursor, span.start)
    cursor = span.end
    return <Text key={span.start}>{before}<Text style={{ color: p.accent, backgroundColor: p.conversationUser }}>{value.slice(span.start, span.end)}</Text></Text>
  })
  // The editable native TextInput owns the spans, caret and keyboard composition.
  return <TextInput ref={ref} {...inputProps}><Text>{runs}{value.slice(cursor)}</Text></TextInput>
}

export function BotMentionOptions({ bots, choose, roster }: { bots: MentionBot[]; choose: (bot: MentionBot) => void; roster?: Bot[] }) {
  const { p, dark } = useTheme()
  if (!bots.length) return null
  const groups = mentionGroups(bots)
  return (
    <ScrollView accessibilityLabel={t('Mention a Bot')} nestedScrollEnabled keyboardShouldPersistTaps="handled"
      style={[styles.list, { backgroundColor: p.card, borderColor: p.line2 }]} contentContainerStyle={styles.listContent}>
      {groups.map(group => <View key={group.key}>
        {group.heading && <Text accessibilityRole="header" style={[typeScale.caption, styles.heading, { color: p.ink2 }]}>{group.heading}</Text>}
        {group.bots.map(bot => <Pressable key={bot.target ?? bot.id} accessibilityRole="button"
          accessibilityLabel={['@' + bot.name, group.heading].filter(Boolean).join(', ')}
          onPress={() => choose(bot)} style={({ pressed }) => [styles.option, pressed && { backgroundColor: p.conversationUser }]}>
          <BotMark bot={roster?.find(item => item.id === bot.id) ?? bot} dark={dark} size={22} />
          <Text numberOfLines={1} style={[typeScale.settingsRow, styles.name, { color: p.ink }]}>@{bot.name}</Text>
        </Pressable>)}
      </View>)}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  list: { flexGrow: 0, maxHeight: 184, borderWidth: StyleSheet.hairlineWidth, borderRadius: 9 },
  listContent: { padding: 3 },
  heading: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2, fontWeight: '600' },
  option: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderRadius: 6 },
  name: { flex: 1, minWidth: 0 },
})
