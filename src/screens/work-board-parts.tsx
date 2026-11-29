// Issue-board pieces of the phone work board, matching the desktop drawer: colored labels,
// card counters, history notes in the activity stream, and pickers for linked work.
import { useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTeam } from '../team/context.tsx'
import { t } from '../ui/i18n.ts'
import { radius, shadow, type as typeScale, useTheme } from '../ui/tokens.ts'
import { phaseIcons, useBoardLookup } from '../../godbot/shared/work-board.js'
import { labelHue, labelParts, priorities } from '../../godbot/shared/work-board-planning.js'
import { BoardButton, BoardText, boardName, phaseTone, type Catalog } from './work-board-management.tsx'
import type { WorkConversationRef } from '../team/work-board-link.ts'

type Palette = ReturnType<typeof useTheme>['p']
export type BoardEvent = {
  kind: string; at: string | number; text?: string; attempt?: number; version?: number
  actor?: string; from?: string; state?: string; execution?: WorkConversationRef
}
export type BoardAudit = { id: string; at: number; reason?: string; changes: { field: string; before: unknown; after: unknown }[] }
export type HistoryEntry = { id: string; at: number; event?: BoardEvent; audit?: BoardAudit }
type Bot = { id: string; name: string }

// The verb that follows the actor in a history note ("Codex reported progress"); the same
// English keys as the desktop drawer, so both clients read alike.
export const eventPhrases: Record<string, string> = {
  created: 'created this work item', 'goal-revised': 'revised the goal', interaction: 'is waiting for an answer or approval',
  progress: 'reported progress', submitted: 'submitted evidence', budget: 'is waiting for budget',
  'budget-released': 'released the budget hold', failover: 'moved the work to another engine', 'goal-rework': 'requested goal rework',
  'prerequisites-resolved': 'cleared the prerequisites', terminal: 'continued in the native terminal', 'goal-settled': 'settled the goal',
  interrupted: 'was interrupted', paused: 'paused the work', 'terminal-closed': 'closed the native terminal',
  approve: 'accepted the evidence', block: 'marked the work blocked', cancel: 'cancelled the work', queue: 'queued the work',
  report: 'reported a result', start: 'started the work', wait: 'is waiting', reject: 'requested changes', reopen: 'reopened the work',
  retry: 'retried the work', transfer: 'transferred the work', dispatch: 'assigned the work', assignment: 'assigned the work',
  ack: 'acknowledged the assignment', failure: 'reported a failure', review: 'reviewed the evidence', rework: 'requested changes',
  note: 'left a note', 'note-delivery-unconfirmed': 'left a note that still needs a delivery check',
}
export const lifecycleNames: Record<string, string> = {
  planned: 'Planned', queued: 'Queued', running: 'Running', waiting: 'Waiting', blocked: 'Blocked',
  review: 'In review', done: 'Done', cancelled: 'Cancelled',
}
export const auditFields: Record<string, string> = {
  description: 'Task description', title: 'Title', criteria: 'Acceptance criteria', priority: 'Priority',
  labels: 'Labels', startDate: 'Start date', dueDate: 'Due date', statusId: 'Task status',
  assignee: 'Owner', parent: 'Parent work item', stage: 'Stage', blockedBy: 'Waits for',
  duplicateOf: 'Duplicate of', customValues: 'Custom property', archived: 'Archived', pendingDispatch: 'Queued',
}

export function labelColors(label: string, dark: boolean) {
  const h = labelHue(label)
  return dark
    ? { bg: `hsl(${h}, 42%, 24%)`, ink: `hsl(${h}, 82%, 86%)`, edge: `hsl(${h}, 50%, 52%)` }
    : { bg: `hsl(${h}, 72%, 92%)`, ink: `hsl(${h}, 62%, 28%)`, edge: `hsl(${h}, 52%, 46%)` }
}

/** A label as on an issue board: one stable color per name, "scope::value" in two parts. */
export function LabelPill({ label, onPress, onRemove, compact = false }: {
  label: string; onPress?: () => void; onRemove?: () => void; compact?: boolean
}) {
  const { p, dark } = useTheme()
  const { scope, value } = labelParts(label)
  const c = labelColors(label, dark)
  const font = [typeScale.caption, { fontWeight: '600' as const }]
  const body = <View style={[parts.pill, compact && parts.pillCompact, scope
    ? { borderWidth: 1, borderColor: c.edge, backgroundColor: p.card }
    : { backgroundColor: c.bg }]}>
    {scope ? <Text numberOfLines={1} style={[font, parts.scope, { backgroundColor: c.edge, color: '#fff' }]}>{scope}</Text> : null}
    <Text numberOfLines={1} style={[font, parts.value, { color: c.ink }]}>{value}</Text>
    {onRemove ? <Pressable accessibilityRole="button" accessibilityLabel={t('Remove label {label}', { label })} hitSlop={8}
      onPress={onRemove} style={parts.remove}>
      <Text style={[font, { color: c.ink }]}>×</Text>
    </Pressable> : null}
  </View>
  if (!onPress) return body
  return <Pressable accessibilityRole="button" accessibilityLabel={t('Filter by label {label}', { label })} hitSlop={4} onPress={onPress}>
    {body}
  </Pressable>
}

/** Subtask progress and the comment count on a card face. */
export function CardCounts({ children, comments }: { children?: { total: number; done: number }; comments?: number }) {
  const { p } = useTheme()
  if (!children?.total && !comments) return null
  const style = [typeScale.caption, { color: p.ink3 }]
  return <View style={parts.counts}>
    {children?.total ? <Text accessibilityLabel={t('Subtasks') + ' ' + children.done + '/' + children.total} style={style}>
      {'☑ ' + children.done + '/' + children.total}</Text> : null}
    {comments ? <Text accessibilityLabel={t('Comments') + ' ' + comments} style={style}>{'💬 ' + comments}</Text> : null}
  </View>
}

const millis = (value: string | number) => typeof value === 'number' ? value : Date.parse(value) || 0
const stamp = (value: number) => new Date(value).toLocaleString()

function actorName(actor: string | undefined, bots: Bot[]) {
  if (!actor || actor === 'host') return 'Godbot'
  if (actor === 'user') return t('You')
  return bots.find(bot => bot.id === actor)?.name ?? t('Bot')
}

function auditValue(value: unknown, field: string, catalog?: Catalog) {
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return '—'
  if (field === 'priority') return t((priorities as Record<string, string>)[String(value)] ?? String(value))
  if (field === 'statusId') return boardName(String(value), 'status', catalog)
  if (field === 'assignee') return boardName(String(value), 'assignee', catalog)
  if (typeof value === 'object') return Array.isArray(value) ? value.join(', ') : JSON.stringify(value)
  return String(value)
}

// As on the desktop, long text edits name the field and keep both versions behind a toggle.
const longFields = new Set(['description', 'criteria'])
function LongChange({ change }: { change: BoardAudit['changes'][number] }) {
  const { p } = useTheme()
  const [open, setOpen] = useState(false)
  const block = [typeScale.small, { color: p.ink, backgroundColor: p.bubble, borderRadius: 7, padding: 8 }]
  return <View style={{ gap: 5 }}>
    <View style={parts.row}>
      <Text style={[typeScale.small, { color: p.ink, fontWeight: '600' }]}>{t(auditFields[change.field] ?? change.field)}</Text>
      <BoardButton compact variant="soft" title={t(open ? 'Hide changes' : 'Show changes')} onPress={() => setOpen(!open)} />
    </View>
    {open ? <>
      <Text selectable style={[block, { textDecorationLine: 'line-through', color: p.ink3 }]}>{String(change.before ?? '') || '—'}</Text>
      <Text selectable style={block}>{String(change.after ?? '') || '—'}</Text>
    </> : null}
  </View>
}

/** One system note in the activity stream: a host event or a planning edit. */
export function HistoryNote({ entry, bots, catalog, openExecution }: {
  entry: HistoryEntry; bots: Bot[]; catalog?: Catalog; openExecution: (ref: WorkConversationRef) => void
}) {
  const { p } = useTheme()
  const [open, setOpen] = useState(false)
  const small = [typeScale.small, { color: p.ink2 }]
  const dot = <View style={[parts.dot, { backgroundColor: entry.audit ? p.accent : noteTone(entry.event?.kind, p) }]} />
  if (entry.audit) {
    const audit = entry.audit
    return <View style={parts.note}>
      {dot}
      <View style={parts.noteBody}>
        <Text style={small}>
          {t('Changed {fields}', { fields: audit.changes.map(change => t(auditFields[change.field] ?? change.field)).join(t(', ')) })}
          <Text style={{ color: p.ink3 }}>{'  ' + stamp(audit.at)}</Text>
        </Text>
        {audit.reason ? <Text style={[small, { fontStyle: 'italic' }]}>{audit.reason}</Text> : null}
        {audit.changes.map(change => {
          if (change.field === 'labels') {
            const before = (change.before as string[]) ?? [], after = (change.after as string[]) ?? []
            const added = after.filter(label => !before.includes(label)), removed = before.filter(label => !after.includes(label))
            return <View key={change.field} style={parts.row}>
              {added.length ? <Text style={small}>{t('Added labels')}</Text> : null}
              {added.map(label => <LabelPill key={'+' + label} label={label} compact />)}
              {removed.length ? <Text style={small}>{t('Removed labels')}</Text> : null}
              {removed.map(label => <LabelPill key={'-' + label} label={label} compact />)}
            </View>
          }
          if (longFields.has(change.field)) return <LongChange key={change.field} change={change} />
          return <Text key={change.field} style={small}>
            <Text style={{ fontWeight: '600', color: p.ink }}>{t(auditFields[change.field] ?? change.field) + ' '}</Text>
            <Text style={{ textDecorationLine: 'line-through', color: p.ink3 }}>{auditValue(change.before, change.field, catalog)}</Text>
            {' → ' + auditValue(change.after, change.field, catalog)}
          </Text>
        })}
      </View>
    </View>
  }
  const event = entry.event!
  const phrase = eventPhrases[event.kind]
  const moved = event.from && event.state && event.from !== event.state
  const text = event.text ? String(event.text) : ''
  const long = text.length > 280 || text.split('\n').length > 5
  return <View style={parts.note}>
    {dot}
    <View style={parts.noteBody}>
      <Text style={small}>
        <Text style={{ fontWeight: '600', color: p.ink }}>{actorName(event.actor, bots)}</Text>
        {' ' + (phrase ? t(phrase) : event.kind.replaceAll('-', ' '))}
        {moved ? '  ' + t(lifecycleNames[event.from!] ?? event.from!) + ' → ' + t(lifecycleNames[event.state!] ?? event.state!) : ''}
        {event.attempt ? '  · ' + t('Attempt {number}', { number: event.attempt }) : ''}
        {event.version ? '  · v' + event.version : ''}
        <Text style={{ color: p.ink3 }}>{'  ' + stamp(entry.at)}</Text>
      </Text>
      {text ? <Text selectable numberOfLines={long && !open ? 5 : undefined}
        style={[typeScale.small, { color: p.ink, backgroundColor: p.bubble, borderRadius: 7, padding: 8 }]}>{text}</Text> : null}
      <View style={parts.row}>
        {long ? <BoardButton compact variant="soft" title={t(open ? 'Show less' : 'Show more')} onPress={() => setOpen(!open)} /> : null}
        {event.execution ? <BoardButton compact variant="soft" title={t('Open execution conversation')}
          onPress={() => openExecution(event.execution!)} /> : null}
      </View>
    </View>
  </View>
}

function noteTone(kind: string | undefined, p: Palette) {
  if (['approve', 'submitted', 'report'].includes(kind ?? '')) return p.green
  if (['reject', 'block', 'failure', 'interrupted'].includes(kind ?? '')) return p.danger
  return p.ink3
}

/** A subtask or linked item row: status glyph, ID and title; optional remove button. */
export function RelatedRow({ entry, open, onRemove }: {
  entry: { id: string; title: string; phase?: string; stage?: number }; open: (id: string) => void; onRemove?: () => void
}) {
  const { p } = useTheme()
  return <View style={parts.related}>
    <Pressable accessibilityRole="button" accessibilityLabel={entry.id + ' ' + entry.title} onPress={() => open(entry.id)}
      style={({ pressed }) => [parts.relatedRow, { borderColor: p.line, backgroundColor: pressed ? p.hover : p.card }]}>
      <Text style={[typeScale.small, { color: entry.phase ? phaseTone(entry.phase, p) : p.ink3, fontWeight: '700' }]}>
        {entry.phase ? (phaseIcons as Record<string, string>)[entry.phase] ?? '○' : '○'}</Text>
      <Text style={[typeScale.caption, { color: p.ink2, fontWeight: '600' }]}>{entry.id}</Text>
      <Text numberOfLines={1} style={[typeScale.small, { color: p.ink, flex: 1 }]}>{entry.title}</Text>
      {entry.stage ? <Text style={[typeScale.caption, { color: p.ink3 }]}>{t('Stage') + ' ' + entry.stage}</Text> : null}
    </Pressable>
    {onRemove ? <BoardButton compact variant="soft" title="×" onPress={onRemove} /> : null}
  </View>
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  return <Modal transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={parts.backdrop} onPress={onClose} accessibilityLabel={t('Close')} />
    <View style={[parts.sheet, shadow(3), { backgroundColor: p.card, paddingBottom: insets.bottom + 14 }]}>
      <View style={parts.sheetHead}>
        <Text accessibilityRole="header" style={[typeScale.headerTitle, { color: p.ink, flex: 1 }]}>{title}</Text>
        <BoardButton compact title={t('Close')} onPress={onClose} />
      </View>
      {children}
    </View>
  </Modal>
}

/** Search the board for a work item to attach as a subtask or prerequisite. */
export function WorkPicker({ title, exclude, onChoose, onClose }: {
  title: string; exclude: string[]; onChoose: (card: { id: string; title: string; version: string }) => void; onClose: () => void
}) {
  const { p } = useTheme()
  const { call, online } = useTeam()
  const [search, setSearch] = useState('')
  const found = (useBoardLookup(call, search, online) as { id: string; title: string; version: string; phase: string }[])
    .filter(card => !exclude.includes(card.id))
  return <Sheet title={title} onClose={onClose}>
    <TextInput autoFocus value={search} onChangeText={setSearch} placeholder={t('Find a work item')} placeholderTextColor={p.ink3}
      accessibilityLabel={t('Find a work item')} style={[parts.input, { color: p.ink, borderColor: p.line2, backgroundColor: p.bubble }]} />
    <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
      {found.slice(0, 12).map(card => <RelatedRow key={card.id} entry={card} open={() => onChoose(card)} />)}
      {search.trim() && !found.length ? <BoardText faint>{t('No matching work items')}</BoardText> : null}
    </ScrollView>
  </Sheet>
}

/** Edit the labels of a work item: remove, pick a label in use, or type a new one. */
export function LabelSheet({ value, catalog, busy, onSave, onClose }: {
  value: string[]; catalog?: Catalog; busy: boolean; onSave: (labels: string[]) => Promise<boolean>; onClose: () => void
}) {
  const { p } = useTheme()
  const [labels, setLabels] = useState(value)
  const [text, setText] = useState('')
  const add = (raw: string) => {
    const name = raw.trim().slice(0, 64)
    if (name && !labels.includes(name) && labels.length < 30) setLabels([...labels, name])
    setText('')
  }
  const needle = text.trim().toLowerCase()
  const suggestions = (catalog?.labels ?? []).map(label => label.name)
    .filter(name => !labels.includes(name) && (!needle || name.toLowerCase().includes(needle))).slice(0, 16)
  return <Sheet title={t('Edit labels')} onClose={onClose}>
    <View style={parts.row}>
      {labels.length ? labels.map(label => <LabelPill key={label} label={label} onRemove={() => setLabels(labels.filter(entry => entry !== label))} />)
        : <BoardText faint>{t('None')}</BoardText>}
    </View>
    <TextInput value={text} onChangeText={setText} onSubmitEditing={() => add(text)} blurOnSubmit={false}
      placeholder={t('Add a label')} placeholderTextColor={p.ink3} accessibilityLabel={t('Add a label')} maxLength={64}
      style={[parts.input, { color: p.ink, borderColor: p.line2, backgroundColor: p.bubble }]} />
    {suggestions.length ? <ScrollView style={{ maxHeight: 160 }} keyboardShouldPersistTaps="handled">
      <View style={parts.row}>{suggestions.map(name => <LabelPill key={name} label={name} onPress={() => add(name)} />)}</View>
    </ScrollView> : null}
    <View style={[parts.row, { justifyContent: 'flex-end' }]}>
      <BoardButton title={t('Cancel')} onPress={onClose} />
      <BoardButton variant="primary" title={t('Save changes')} disabled={busy} onPress={() => void (async () => {
        const next = text.trim() ? [...new Set([...labels, text.trim().slice(0, 64)])] : labels
        if (await onSave(next)) onClose()
      })()} />
    </View>
  </Sheet>
}

const parts = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, overflow: 'hidden', maxWidth: 220 },
  pillCompact: { maxWidth: 160 },
  scope: { paddingHorizontal: 7, paddingVertical: 2 },
  value: { paddingHorizontal: 7, paddingVertical: 2, flexShrink: 1 },
  remove: { paddingRight: 7, paddingLeft: 1 },
  counts: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  note: { flexDirection: 'row', gap: 9, paddingVertical: 3 },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 5 },
  noteBody: { flex: 1, gap: 5, minWidth: 0 },
  related: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  relatedRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.32)' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 14, gap: 10 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 9 },
})
