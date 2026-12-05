import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { ToolAgent } from '../../connection.ts'
import { useTeam } from '../../team/context.tsx'
import { ChevronRightIcon } from '../../ui/icons.tsx'
import { t } from '../../ui/i18n.ts'
import { type Palette, type as typeScale } from '../../ui/tokens.ts'
import type { ChatItem } from './items.tsx'
import { agentAction, agentStatus } from './tool-agent.ts'
import type { ItemRow } from './tool-groups.ts'

const statusLabels: Record<string, string> = { running: 'Running', completed: 'Done', failed: 'Failed',
  pending: 'Pending', interrupted: 'Interrupted', declined: 'Declined' }
const fields = { cwd: 'Working folder', input: 'Input', output: 'Output', error: 'Error', changes: 'Changes' }
type Details = Partial<Record<keyof typeof fields, string>> & { agent?: ToolAgent }

export function ToolGroupCard({ tools, p, conversation, open, onToggle }: { tools: ItemRow[]; p: Palette; conversation: boolean; open: boolean; onToggle: () => void }) {
  const name = t('{count} tool calls', { count: tools.length })
  const running = tools.filter(({ item }) => item.status === 'running' || item.status === 'pending').length
  const runningLabel = running ? t('{count} running', { count: running }) : ''
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
    accessibilityLabel={runningLabel ? `${name}, ${runningLabel}` : name} onPress={onToggle}
    style={({ pressed }) => [styles.heading, conversation && styles.inlineHeading, { backgroundColor: pressed ? p.hover : undefined }]}>
    <View style={open ? styles.chevronOpen : undefined}>
      <ChevronRightIcon size={15} color={p.ink2} />
    </View>
    <Text style={[typeScale.small, { color: p.ink2 }]}>{name}</Text>
    {runningLabel ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{runningLabel}</Text> : null}
  </Pressable>
}

export function ToolCard({ item, p, conversation, open, onToggle, scope, onOpenBoardItem }: {
  item: ChatItem; p: Palette; conversation: boolean; open: boolean; onToggle?: () => void; scope?: 'delegated'
  onOpenBoardItem?: (id: string) => void
}) {
  const { call } = useTeam()
  const { botId, sessionId, turn, toolId, status, name, text, workItemId } = item
  const [detail, setDetail] = useState<Details | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const canOpen = !!toolId && !!botId && !!sessionId && turn !== undefined
  const isAgent = item.agent !== undefined || name === 'collabAgentToolCall' || name === 'subAgentActivity'
  const agentPreview = JSON.stringify(item.agent)
  const liveTool = (scope === 'delegated' || isAgent) && (status === 'running' || status === 'pending')
  const liveAgent = item.agent?.action === 'started' && item.agent.agents?.some(agent => agent.status === 'running')
  useEffect(() => {
    if (!open || !canOpen) return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let runningAgent = liveAgent
    setDetail(null)
    setFailed(false)
    const load = async () => {
      try {
        const data = await call('chat-tool', { botId, sessionId, turn, toolId, ...(scope ? { scope } : {}) }) as Details
        if (!current) return
        setDetail(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data)
        setFailed(false)
        runningAgent = data.agent?.action === 'started' && data.agent.agents?.some(agent => agent.status === 'running')
      } catch {
        if (current) setFailed(true)
      }
      if (current && (liveTool || runningAgent)) timer = setTimeout(() => void load(), 1200)
    }
    void load()
    return () => { current = false; clearTimeout(timer) }
  }, [open, canOpen, botId, sessionId, turn, toolId, status, scope, call, retry, liveTool, liveAgent, agentPreview])
  const label = t(statusLabels[status ?? ''] ?? 'Unknown')
  const agent = detail?.agent ?? item.agent
  const title = isAgent || agent ? t(agentAction(agent?.action)) : name
  const targets = agent?.agents ?? []
  const targetStatus = targets.length === 1 ? t(agentStatus(targets[0].status)) : ''
  const preview = targets.length > 1 ? t('{count} agents', { count: targets.length })
    : [targets[0]?.path, targetStatus].filter(Boolean).join(' · ')
  const subtitle = preview || text
  const showStatus = label !== targetStatus && !(status === 'completed' && (targetStatus || (conversation && !open)))
  const heading = <>
    <Text numberOfLines={conversation && !open ? 1 : undefined}
      style={[typeScale.small, styles.target, { color: conversation ? p.ink2 : p.ink, fontWeight: conversation ? '500' : '600' }]}>{title}</Text>
    {subtitle ? <Text numberOfLines={open ? undefined : conversation ? 1 : 2} style={[typeScale.caption, styles.target, { color: p.ink2 }]}>{subtitle}</Text> : null}
    {showStatus ? <Text style={[typeScale.caption, !conversation && styles.status, { color: status === 'failed' ? p.danger : status === 'running' ? p.accent : p.ink2 }]}>{label}</Text> : null}
    {scope === 'delegated' && item.exitCode !== undefined
      ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Exit code {code}', { code: item.exitCode })}</Text> : null}
    {scope === 'delegated' && item.durationMs !== undefined
      ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('{seconds} s', { seconds: (item.durationMs / 1000).toFixed(1) })}</Text> : null}
    {conversation && canOpen ? <View style={open ? styles.chevronOpen : undefined}><ChevronRightIcon size={14} color={p.ink2} /></View> : null}
  </>
  const linked = workItemId && onOpenBoardItem
  const headingStyle = [styles.heading, conversation && styles.inlineHeading, linked ? styles.workHeading : undefined]
  const callHeading = canOpen
    ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={[title, subtitle, showStatus ? label : ''].filter(Boolean).join(', ')}
        style={({ pressed }) => [...headingStyle, pressed && { backgroundColor: p.hover }]} onPress={onToggle}>{heading}</Pressable>
    : <View style={headingStyle}>{heading}</View>
  return <View style={conversation ? undefined : [styles.card, { borderColor: p.line2 }]}>
    {workItemId && onOpenBoardItem ? (
      <View style={styles.toolHeader}>
        {callHeading}
        <Pressable accessibilityRole="button" accessibilityLabel={t('Open work item {id}', { id: workItemId })}
          onPress={() => onOpenBoardItem(workItemId)} style={({ pressed }) => [styles.workLink, pressed && { backgroundColor: p.hover }]}>
          <Text style={[typeScale.caption, { color: p.accent }]}>{workItemId}</Text>
        </Pressable>
      </View>
    ) : callHeading}
    {open && canOpen ? <View style={[styles.body, { borderColor: p.line }, conversation && [styles.inlineBody, { backgroundColor: p.card }]]}>
      {failed ? <Text accessibilityRole="button" onPress={() => setRetry(n => n + 1)} style={{ color: p.accent }}>{t('Retry')}</Text>
        : detail === null ? <Text style={{ color: p.ink2 }}>{t('Loading…')}</Text>
        : <ToolDetails detail={detail} p={p} />}
    </View> : null}
  </View>
}

function ToolDetails({ detail, p }: { detail: Details; p: Palette }) {
  const { agent } = detail
  const rows = (Object.keys(fields) as (keyof typeof fields)[]).map(key => [fields[key], detail[key]] as const)
  const agentRows = [
    [agent?.action === 'sendInput' || agent?.action === 'sendMessage' ? 'Message' : 'Task prompt', agent?.prompt],
    ['Model', agent?.model],
    ['Reasoning effort', agent?.reasoningEffort],
  ] as const
  const agents = agent?.agents ?? []
  const values = [...agentRows, ...rows].filter(([, value]) => value)
  if (values.length === 0 && agents.length === 0 && !agent?.truncated) return <Text style={{ color: p.ink2 }}>{t('No tool details recorded')}</Text>
  return <>
    {values.map(([label, value]) => <View key={label}>
      <Text style={[typeScale.caption, { color: p.ink2 }]}>{t(label)}</Text>
      <Text selectable style={[typeScale.small, { color: p.ink }]}>{value}</Text>
    </View>)}
    {agents.length > 0 ? <View style={styles.agents}>
      <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Agents')}</Text>
      {agents.map(target => <View key={target.threadId} style={[styles.agent, { borderColor: p.line2 }]}>
        <View style={styles.agentHeading}>
          <Text selectable style={[typeScale.small, styles.agentName, { color: p.ink, fontWeight: '600' }]}>{target.path || target.threadId}</Text>
          {target.status ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t(agentStatus(target.status))}</Text> : null}
        </View>
        {target.path ? <Text selectable style={[typeScale.caption, { color: p.ink2 }]}>{target.threadId}</Text> : null}
        {target.message ? <Text selectable style={[typeScale.small, { color: p.ink }]}>{target.message}</Text> : null}
      </View>)}
    </View> : null}
    {agent?.truncated ? <Text style={[typeScale.caption, { color: p.ink2 }]}>{t('Agent details were truncated')}</Text> : null}
  </>
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 9, marginVertical: 3 },
  heading: { minHeight: 44, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', paddingHorizontal: 10, paddingVertical: 7, gap: 7 },
  toolHeader: { flexDirection: 'row', alignItems: 'center' },
  workHeading: { flexShrink: 1, minWidth: 0 },
  workLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 6 },
  inlineHeading: { paddingHorizontal: 6, paddingVertical: 4, borderRadius: 6, gap: 6 },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  target: { flexShrink: 1 },
  status: { marginLeft: 'auto' },
  body: { borderTopWidth: StyleSheet.hairlineWidth, padding: 10, gap: 8 },
  inlineBody: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, marginBottom: 8 },
  agents: { gap: 6 },
  agent: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 6, padding: 8, gap: 4 },
  agentHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  agentName: { flex: 1, minWidth: 0 },
})
