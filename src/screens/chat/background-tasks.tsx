import * as Clipboard from 'expo-clipboard'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native'
import { backgroundKindLabel, backgroundTaskTitle, outputSize } from '../../../godbot/shared/background-tasks.js'
import type { BackgroundTask } from '../../connection.ts'
import { partTasks } from '../../team/background-tasks.ts'
import { useTeam } from '../../team/context.tsx'
import { elapsedLabel } from '../../team/member-work.ts'
import { ChevronRightIcon } from '../../ui/icons.tsx'
import { hostText, t } from '../../ui/i18n.ts'
import { radius, type Palette, type as typeScale, useTheme } from '../../ui/tokens.ts'
import { ProcessSheet, useNow } from './member-work.tsx'

// One chat part's background work, task by task, in a sheet over the chat: what each
// task is, the command that started it, how long it has run, the end of its output
// while it runs, and its stop. The chat's status line opens it, as on the desktop
// (background-tasks.js there); the host lists the tasks in `work.background`.

// The output is read again while its section is open; the CLI keeps its last 8 KiB.
const OUTPUT_POLL_MS = 2000
const COPIED_MS = 1600

type Call = (endpoint: string, payload?: unknown) => Promise<unknown>
interface Output { output: string; shownBytes: number; totalBytes: number; truncated: boolean }

function TaskOutput({ call, sessionId, task, initiallyOpen, p }: { call: Call; sessionId: string; task: BackgroundTask; initiallyOpen: boolean; p: Palette }) {
  const [open, setOpen] = useState(initiallyOpen)
  const [answer, setAnswer] = useState<Output | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const view = useRef<ScrollViewInstance>(null)
  useEffect(() => {
    if (!open) return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      try {
        const data = await call('background-output', { sessionId, taskId: task.id }) as Output
        if (!current) return
        setAnswer(previous => (previous?.output === data.output && previous.totalBytes === data.totalBytes ? previous : data))
        setFailed(false)
      } catch {
        if (current) setFailed(true)
        return
      }
      if (current) timer = setTimeout(() => void read(), OUTPUT_POLL_MS)
    }
    void read()
    return () => { current = false; clearTimeout(timer) }
  }, [open, call, sessionId, task.id, retry])
  return <View style={styles.section}>
    <Pressable testID="background-task-output-toggle" accessibilityRole="button" accessibilityState={{ expanded: open }}
      onPress={() => setOpen(value => !value)} style={styles.sectionHead}>
      <View style={open ? styles.chevronOpen : undefined}><ChevronRightIcon size={14} color={p.ink2} /></View>
      <Text style={[typeScale.caption, { color: p.ink2, fontWeight: '600' }]}>{t('Recent output')}</Text>
    </Pressable>
    {!open ? null : answer === null && !failed
      ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Loading…')}</Text>
      : <>
        {answer !== null ? <ScrollView ref={view} nestedScrollEnabled style={[styles.code, { backgroundColor: p.hover }]}
          onContentSizeChange={() => view.current?.scrollToEnd({ animated: false })}>
          <Text testID="background-task-output" selectable style={[styles.mono, { color: p.ink }]}>{answer.output === '' ? t('No output yet') : answer.output}</Text>
        </ScrollView> : null}
        {answer?.truncated ? <Text style={[typeScale.caption, { color: p.ink2 }]}>
          {t('Showing the last {size} of {total}', { size: outputSize(answer.shownBytes), total: outputSize(answer.totalBytes) })}
        </Text> : null}
        {failed ? <View style={styles.row}>
          <Text accessibilityRole="alert" style={[typeScale.caption, { color: p.danger, flexShrink: 1 }]}>{t('Could not read the output')}</Text>
          <Text accessibilityRole="button" style={[typeScale.caption, { color: p.accent }]} onPress={() => setRetry(value => value + 1)}>{t('Retry')}</Text>
        </View> : null}
      </>}
  </View>
}

// A task's stop asks once more first: the Bot hears that its command was stopped.
function StopTask({ call, sessionId, task, p }: { call: Call; sessionId: string; task: BackgroundTask; p: Palette }) {
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'stopping'>('idle')
  const [error, setError] = useState('')
  const stop = async () => {
    setPhase('stopping')
    setError('')
    try {
      await call('background-stop', { sessionId, taskId: task.id })
      // The task leaves the list once the host's next state says it ended.
    } catch (failure) {
      // "That background task has ended": the list catches up with the host's next state.
      const message = (failure as { message?: string })?.message
      setError(message ? hostText(message) : t('Could not stop the task'))
      setPhase('idle')
    }
  }
  const action = (label: string, onPress: (() => void) | undefined, testID?: string, danger = true) =>
    <Pressable testID={testID} accessibilityRole="button" disabled={onPress === undefined} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [styles.action, pressed && { backgroundColor: p.hover }]}>
      <Text style={[typeScale.small, { color: onPress === undefined ? p.ink3 : danger ? p.danger : p.accent }]}>{label}</Text>
    </Pressable>
  return <View style={{ gap: 4 }}>
    {phase === 'confirm' ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Stopping ends the command. The Bot is told and may reply.')}</Text> : null}
    <View style={styles.row}>
      {phase === 'idle' ? action(t('Stop task'), () => setPhase('confirm'), 'background-task-stop') : null}
      {phase === 'confirm' ? action(t('Confirm stop'), () => void stop(), 'background-task-confirm-stop') : null}
      {phase === 'confirm' ? action(t('Cancel'), () => setPhase('idle'), undefined, false) : null}
      {phase === 'stopping' ? action(t('Stopping…'), undefined) : null}
    </View>
    {error ? <Text accessibilityRole="alert" style={[typeScale.caption, { color: p.danger }]}>{error}</Text> : null}
  </View>
}

function TaskCard({ call, sessionId, task, outputOpen, canStop, now, p }: { call: Call; sessionId: string; task: BackgroundTask; outputOpen: boolean; canStop: boolean; now: number; p: Palette }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])
  const since = task.since
  return <View testID="background-task" style={[styles.card, { borderColor: p.line2, backgroundColor: p.card }]}>
    <View style={styles.head}>
      <Text style={[typeScale.caption, styles.kind, { color: p.ink2, backgroundColor: p.hover }]}>{backgroundKindLabel(task.kind, t)}</Text>
      {task.agent ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{task.agent}</Text> : null}
      {since !== undefined ? <Text style={[typeScale.caption, styles.clock, { color: p.ink2 }]}>
        {t('Running for {time}', { time: elapsedLabel(Math.max(1000, now - since)) })}
      </Text> : null}
    </View>
    <Text testID="background-task-title" selectable style={[typeScale.settingsRow, { color: p.ink, fontWeight: '600' }]}>{backgroundTaskTitle(task, t)}</Text>
    {task.command ? <View style={styles.section}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text style={[typeScale.caption, { color: p.ink2, fontWeight: '600' }]}>{t('Command')}</Text>
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void Clipboard.setStringAsync(task.command ?? '').then(() => setCopied(true))}
          style={({ pressed }) => [styles.action, pressed && { backgroundColor: p.hover }]}>
          <Text style={[typeScale.small, { color: p.accent }]}>{copied ? t('Copied') : t('Copy command')}</Text>
        </Pressable>
      </View>
      <Text testID="background-task-command" selectable style={[styles.mono, styles.code, { color: p.ink, backgroundColor: p.hover }]}>{task.command}</Text>
    </View> : null}
    {task.output ? <TaskOutput call={call} sessionId={sessionId} task={task} initiallyOpen={outputOpen} p={p} /> : null}
    {task.stop && canStop ? <StopTask call={call} sessionId={sessionId} task={task} p={p} /> : null}
  </View>
}

export function BackgroundTasksSheet({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const { call, team } = useTeam()
  const { p } = useTheme()
  const tasks = partTasks(team?.work, sessionId)
  const now = useNow(tasks.length > 0)
  return <ProcessSheet title={t('Background tasks')} visible onClose={onClose}>
    <ScrollView testID="background-tasks-sheet" style={[styles.body, { borderTopColor: p.line }]} contentContainerStyle={styles.bodyContent}>
      <Text testID="background-tasks-status" accessibilityLiveRegion="polite" style={[typeScale.small, { color: p.ink2 }]}>
        {tasks.length === 0 ? t('All background tasks have ended') : t('Replies when done')}
      </Text>
      {tasks.map(task => <TaskCard key={task.id} call={call} sessionId={sessionId} task={task} outputOpen={tasks.length === 1}
        canStop={!team?.readOnly} now={now} p={p} />)}
    </ScrollView>
  </ProcessSheet>
}

const styles = StyleSheet.create({
  body: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  bodyContent: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 24, gap: 10 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, padding: 12, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  kind: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, overflow: 'hidden' },
  clock: { marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  section: { gap: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  action: { minHeight: 32, paddingHorizontal: 8, borderRadius: radius.pill, justifyContent: 'center' },
  code: { maxHeight: 260, borderRadius: radius.input, padding: 8 },
  mono: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18 },
})
