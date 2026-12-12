import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, Dimensions, FlatList, KeyboardAvoidingView, Linking, Modal, Pressable, StyleSheet, Text, View, ScrollView, type ListRenderItem } from 'react-native'
import { useIsFocused, useNavigation } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Haptics from 'expo-haptics'
import { downloadFile } from '../team/file-download.ts'
import * as Sharing from 'expo-sharing'
import type { AgentRoute, Approval, Bot, DelegatedToolsRef, Question, Room } from '../connection.ts'
import { createChatCache, joinChatItems } from '../team/chat-cache.ts'
import { connectorCanConnectOnMobile } from '../team/connectors.ts'
import { useTeam } from '../team/context.tsx'
import { anchoredItems } from '../../godbot/shared/work-board.js'
import { agentNameOf, signInPlace } from '../team/local-sign-in.ts'
import { cardOrigin, partWork, worksInBackground } from '../team/bot-sessions.ts'
import { LocalSignIn } from './chat/local-sign-in.tsx'
import { AgentRouteBar } from './agent-routing.tsx'
import { FailoverActivity } from './bot-failover.tsx'
import { markSeen } from '../team/seen.ts'
import { messageClock, t } from '../ui/i18n.ts'
import { ErrorBoundary } from '../ui/error-boundary.tsx'
import { shadow, useTheme } from '../ui/tokens.ts'
import { Avatar, RoomAvatar } from '../ui/marks.tsx'
import { ArrowDownIcon } from '../ui/icons.tsx'
import { workPhrase } from '../ui/phrases.ts'
import { ActionRow, DelegatedProgressRow, Dock } from './chat/dock.tsx'
import { chatSubmission, type ConversationChoice, type ReferenceCursor } from './chat/conversation-references.ts'
import { Composer, type Photo } from './chat/composer.tsx'
import { MessageQueue, type ChatQueue } from './chat/message-queue.tsx'
import type { ChatSendMode } from './chat/send-mode.ts'
import { BotDeliveries } from './chat/bot-deliveries.tsx'
import { BotGoalCard } from './chat/bot-goal.tsx'
import { AutomationPanel } from './automation.tsx'
import { Actions, Item, keysOf, PhotoViewer, PhotoViewerCtx, type ChatItem, type FileRef, type ImageRef } from './chat/items.tsx'
import { ToolGroupCard } from './chat/tool-card.tsx'
import { DelegatedToolsSheet, MemberWorkSheet } from './chat/member-work.tsx'
import { BackgroundTasksSheet } from './chat/background-tasks.tsx'
import { partTasks } from '../team/background-tasks.ts'
import { backgroundSummary } from '../../godbot/shared/background-tasks.js'
import { processEntries, workAt, type LineWork, type MemberWorkOpen } from '../team/member-work.ts'
import { groupToolRows, toolGroupOpen, type ChatRow } from './chat/tool-groups.ts'
import { chatLayout, CONVERSATION_INSET, CONVERSATION_WIDTH, type ChatLayout } from './chat/layout.ts'
import { bumpMarkdownImageCache } from './chat/markdown.tsx'

// Feed events refresh the chat as things happen; the poll only catches what a
// dropped event missed, so it runs rarely.
const POLL_MS = 15_000
// Room between the composer and an open keyboard; the composer's own bottom margin
// is the safe area, which the keyboard covers.
const KEYBOARD_GAP = 6

interface ChatPage { queue?: ChatQueue; sessionId?: string; items: ChatItem[]; cursor: unknown; inlineTools?: boolean; agentRoute?: AgentRoute | null }
interface ChatWindow { key: string; page: ChatPage | null; older: ChatItem[]; olderCursor?: unknown }

// A refreshed page reuses the item objects that did not change, so the memoized
// rows keep their identity and only new or changed rows render again.
function keepSame(prev: ChatItem[], next: ChatItem[]): ChatItem[] {
  const prevKeys = keysOf(prev)
  const known = new Map(prev.map((item, index) => [prevKeys[index], item]))
  const nextKeys = keysOf(next)
  let same = prev.length === next.length
  const merged = next.map((item, index) => {
    const old = known.get(nextKeys[index])
    if (old !== undefined && JSON.stringify(old) === JSON.stringify(item)) { if (prev[index] !== old) same = false; return old }
    same = false
    return item
  })
  return same ? prev : merged
}

// The last page of each chat opened in this run, so going back to a chat shows it at
// once and the read only brings what changed. Kept in memory only.
const PAGES_KEPT = 16
const pages = createChatCache<ChatPage, ChatItem>(PAGES_KEPT)

// Remember scroll positions across chat switches and reconnects so reading history
// stays where the user scrolled when new replies or state refreshes land.
const SCROLL_OFFSETS_KEPT = 50
const scrollOffsets = new Map<string, number>()
const historyAnchor = { minIndexForVisible: 0 }
function scrollPosition(offset: number) {
  if (offset > 600) return 'history'
  return offset > 60 ? 'nearby' : 'latest'
}
function keepScrollOffset(key: string, offset: number): void {
  scrollOffsets.delete(key)
  scrollOffsets.set(key, Math.max(0, offset))
  if (scrollOffsets.size > SCROLL_OFFSETS_KEPT) {
    const oldest = scrollOffsets.keys().next().value
    if (oldest !== undefined) scrollOffsets.delete(oldest)
  }
}

// A chat read started before the chat is on screen: on launch the last chat is asked
// for while the team state is still on its way, and the chat takes that answer.
const reads = new Map<string, Promise<ChatPage>>()
const readChat = (call: (endpoint: string, payload?: unknown) => Promise<unknown>, room: boolean, id: string, partId?:string, messageId?:string) => {
  const seq = messageId?.match(/^(?:[a-z]+:)?(\d+)$/i)?.[1]
  const anchor = {partId,anchorSeq:seq===undefined?undefined:Number(seq)}
  return (room ? call('room-chat', { roomId:id, steps:true,...anchor }) : call('chat', { botId:id,steps:true,inlineTools:true,turnStatuses:true,...anchor })) as Promise<ChatPage>
}
export function prefetchChat(call: (endpoint: string, payload?: unknown) => Promise<unknown>, computerId: string, target: { kind: 'bot' | 'room'; id: string }) {
  const key = `${computerId}:${target.kind}:${target.id}`
  if (pages.has(key) || reads.has(key)) return
  const read = readChat(call, target.kind === 'room', target.id)
  reads.set(key, read)
  read.catch(() => {}).finally(() => { if (reads.get(key) === read) setTimeout(() => reads.delete(key), 5000) })
}

// Messages the phone sent that the chat has not shown back yet, per chat. They live
// outside the screen so a send keeps going, and stays visible, across chat switches.
interface Outgoing { item: ChatItem; text: string; references: ConversationChoice[]; photos: Photo[]; sessionId: string; delivery?: ChatSendMode; known?: Set<string> }
const outbox = new Map<string, Outgoing[]>()
const outboxListeners = new Set<() => void>()
const EMPTY: Outgoing[] = []
const outboxOf = (key: string) => outbox.get(key) ?? EMPTY
function setOutbox(key: string, update: (list: Outgoing[]) => Outgoing[]) {
  const next = update(outboxOf(key))
  if (next.length === 0) outbox.delete(key); else outbox.set(key, next)
  for (const listener of outboxListeners) listener()
}
const subscribeOutbox = (listener: () => void) => { outboxListeners.add(listener); return () => { outboxListeners.delete(listener) } }

// The same message as the phone sent: the text the computer keeps (trimmed) and as many photos.
const sameMessage = (item: ChatItem, sent: ChatItem) =>
  item.kind === 'user' && (item.text ?? '').trim() === (sent.text ?? '').trim()
  && (item.imageRefs?.length ?? item.images ?? 0) === (sent.localImages?.length ?? 0)

// The shared chat body for both shells: an inverted list (newest at the bottom, older
// pages load as it scrolls up), the pending dock and the composer. `header` is the
// shell's own (back row or pill).
export function ChatView({ bot, room, header, onMissing, sessionReadOnly = false, boardPart, boardMessage, boardTurn, boardReference, boardMember }: {
  bot?: Bot; room?: Room; header: React.ReactNode; onMissing?: () => void; sessionReadOnly?: boolean
  boardPart?:string;boardMessage?:string;boardTurn?:number;boardReference?:boolean
  boardMember?: MemberWorkOpen
}) {
  const navigation = useNavigation<any>()
  const { team, call, refresh: refreshTeam, computer, hello } = useTeam()
  const { p, dark } = useTheme()
  const insets = useSafeAreaInsets()
  const id = bot?.id ?? room?.id ?? ''
  const targetKey = `${computer?.hostDeviceId ?? ''}:${room !== undefined ? 'room' : 'bot'}:${id}`
  const supportsQueue = hello?.capabilities.includes('chat-queue') === true
  const supportsQueueUpdate = hello?.capabilities.includes('chat-queue-update') === true
  const supportsSendMode = hello?.capabilities.includes('chat-send-mode') === true
  const activePart = boardPart ?? bot?.sessionId ?? (supportsQueue ? room?.sessionId : undefined)
  const chatKey = (activePart === undefined ? targetKey : `${targetKey}:${activePart}`) + (boardPart ? ':board:'+(boardMessage??boardTurn??'') : '')
  const cached = pages.get(chatKey)
  const [pageState, setPageState] = useState<ChatWindow>(() => ({
    key: chatKey,
    page: cached?.page ?? null,
    older: cached?.older ?? [],
    olderCursor: cached?.cursor,
  }))
  const page = pageState.key === chatKey ? pageState.page : (cached?.page ?? null)
  const older = pageState.key === chatKey ? pageState.older : (cached?.older ?? [])
  const olderCursor = pageState.key === chatKey ? pageState.olderCursor : cached?.cursor
  const cursor = olderCursor === undefined ? page?.cursor : olderCursor
  const [gone, setGone] = useState(false)
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({})
  // A failed load clears itself on the next good one.
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [position, setPosition] = useState(() => scrollPosition(scrollOffsets.get(chatKey) ?? 0))
  const awayFromLatest = position === 'history'
  const [unreadBelow, setUnreadBelow] = useState(0)
  // Each poll loop owns a generation number; a chat switch bumps it so stale
  // loops and in-flight refreshes stop writing instead of fighting the new chat.
  const generation = useRef(0)
  const list = useRef<FlatList<ChatRow>>(null)
  const loading = useRef(false)
  const pendingRestore = useRef(scrollOffsets.get(chatKey) ?? 0)
  const prevPageItemsLenRef = useRef(0)
  const prevSigRef = useRef('')

  useEffect(() => {
    prevSigRef.current = ''
  }, [chatKey])

  // One chat read at a time, like the team state: a burst of messages becomes one
  // read now and at most one more after it.
  const reading = useRef(false)
  const again = useRef(false)
  const refresh = useCallback(async (gen: number): Promise<void> => {
    if (id === '' || generation.current !== gen) return
    if (reading.current) { again.current = true; return }
    reading.current = true
    try {
      const early = reads.get(targetKey)
      reads.delete(targetKey)
      const prefetched = await early?.catch(() => undefined)
      if (generation.current !== gen) return
      const next = !boardPart && prefetched !== undefined && (activePart === undefined || prefetched.sessionId === activePart)
        ? prefetched
        : await readChat(call, room !== undefined, id, boardPart, boardMessage)
      if (generation.current === gen) {
        if (activePart !== undefined && next.sessionId !== undefined && next.sessionId !== activePart) {
          refreshTeam?.()
          return
        }
        let lastBot: ChatItem | undefined
        let botCount = 0
        for (let i = next.items.length - 1; i >= 0; i -= 1) {
          const entry = next.items[i]
          if (!entry.live && (entry.kind === 'bot' || entry.kind === 'post')) {
            if (lastBot === undefined) lastBot = entry
            botCount += 1
          }
        }
        const sig = `${next.sessionId ?? ''}:${botCount}:${lastBot?.id ?? lastBot?.seq ?? ''}:${lastBot?.text?.length ?? ''}`
        if (prevSigRef.current !== '' && prevSigRef.current !== sig) bumpMarkdownImageCache()
        prevSigRef.current = sig
        setPageState(prev => {
          if (prev.key !== chatKey || !prev.page || prev.page.sessionId !== next.sessionId)
            return { key: chatKey, page: next, older: [] }
          const page = { ...next, items: keepSame(prev.page.items, next.items) }
          if (prev.olderCursor !== undefined && JSON.stringify(prev.page.cursor) !== JSON.stringify(next.cursor)) {
            // The latest page slid forward. Keep the rows already read above
            // its new boundary, or re-page from the new cut after a long gap.
            const cut = keysOf(prev.page.items).indexOf(keysOf(next.items)[0])
            if (cut < 0) return { key: chatKey, page, older: [] }
            return { ...prev, page, older: [...prev.older, ...prev.page.items.slice(0, cut).filter(row => !row.live)] }
          }
          return { ...prev, page }
        })
        setLoadError(null)
      }
    } catch (failure) {
      if (generation.current !== gen) return
      const code = (failure as { code?: string })?.code
      if (code === 'bot/not-found') { setGone(true); onMissing?.() }
      // Offline is the link's state, not this chat's; the reconnect refreshes.
      else if (code !== 'link/offline') setLoadError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      reading.current = false
      // The latest refresh, not this closure's: the chat may have changed meanwhile.
      if (again.current) { again.current = false; void latest.current(generation.current) }
    }
  }, [call, id, chatKey, targetKey, activePart, room !== undefined, refreshTeam, boardPart, boardMessage])
  const latest = useRef(refresh)
  latest.current = refresh

  useEffect(() => {
    const gen = ++generation.current
    const kept = pages.get(chatKey)
    setPageState({ key: chatKey, page: kept?.page ?? null, older: kept?.older ?? [], olderCursor: kept?.cursor })
    setGone(false)
    const saved = scrollOffsets.get(chatKey) ?? 0
    pendingRestore.current = saved
    prevPageItemsLenRef.current = kept?.page?.items.length ?? 0
    setPosition(scrollPosition(saved))
    setUnreadBelow(0)
    let timer: ReturnType<typeof setTimeout> | undefined
    const loop = async () => {
      await refresh(gen)
      if (generation.current === gen) timer = setTimeout(() => void loop(), POLL_MS)
    }
    void loop()
    return () => { clearTimeout(timer); if (generation.current === gen) generation.current += 1 }
  }, [refresh, chatKey])

  // Track newly appended messages while scrolled up reading history.
  const latestItemsLen = page?.items.length ?? 0
  useEffect(() => {
    const prev = prevPageItemsLenRef.current
    if (prev > 0 && latestItemsLen > prev && awayFromLatest) {
      setUnreadBelow(n => n + (latestItemsLen - prev))
    }
    prevPageItemsLenRef.current = latestItemsLen
  }, [latestItemsLen, awayFromLatest])

  // What this chat shows is kept for the next visit.
  useEffect(() => {
    if (pageState.page !== null) pages.keep(chatKey, pageState.key, { page: pageState.page, older: pageState.older, cursor: pageState.olderCursor })
  }, [pageState, chatKey])

  // Accept a previous page only if it still adjoins this chat's visible window.
  const loadMore = useCallback(async () => {
    if (cursor == null || id === '' || loading.current) return
    const gen = generation.current
    loading.current = true
    setLoadingOlder(true)
    try {
      const next = (room !== undefined
        ? await call('room-chat', { roomId: room.id, partId:boardPart, cursor, steps: true })
        : await call('chat', { botId: id, partId:boardPart, cursor, steps: true, inlineTools: true, turnStatuses: true })) as ChatPage
      if (generation.current !== gen) return
      if (activePart !== undefined && next.sessionId !== undefined && next.sessionId !== activePart) {
        refreshTeam?.()
        return
      }
      setPageState(prev => {
        const boundary = prev.olderCursor === undefined ? prev.page?.cursor : prev.olderCursor
        return prev.key !== chatKey || prev.page?.sessionId !== page?.sessionId || JSON.stringify(boundary) !== JSON.stringify(cursor)
          ? prev : { ...prev, olderCursor: next.cursor, older: [...next.items, ...prev.older] }
      })
    } catch { /* keep the page we have */ }
    finally { loading.current = false; setLoadingOlder(false) }
  }, [call, id, room?.id, chatKey, cursor, page?.sessionId, activePart, refreshTeam])

  const sessionId = activePart ?? page?.sessionId ?? room?.id ?? id
  const loadMentionDirectory = useCallback(() => call('bot-directory', { sessionId }), [call, sessionId])
  const loadReferences = useCallback((query: string, before?: ReferenceCursor) =>
    call('conversation-references', { sessionId, query, ...(before ? { before } : {}) }), [call, sessionId])
  const mentionBots = useMemo(() => {
    const bots = team?.bots ?? []
    if (room === undefined) return bots.filter(item => item.id !== bot?.id)
    const byId = new Map(bots.map(item => [item.id, item]))
    return (room.members ?? []).map(member => byId.get(member)).filter(item => item !== undefined)
  }, [team?.bots, room, bot?.id])
  const question: Question | undefined = team?.questions?.[sessionId]
  const approvals = (team?.work?.approvals ?? []).filter((entry: Approval) => entry.sessionId === sessionId || (entry.roomId !== undefined && entry.roomId === room?.id))
  // The part on screen's own work: while another session of the Bot runs in the
  // background, the Bot's work may be that one's (bot-sessions.ts partWork).
  const doing = bot !== undefined ? partWork(bot, sessionId, team) : undefined
  const delegated = bot !== undefined ? team?.work?.delegated?.[sessionId] : undefined
  const activeTools = team?.work?.activeTools
  const inlineTool = activeTools === undefined && doing && !doing.tool
    ? page?.items.findLast(item => item.kind === 'tool' && item.status === 'running') : undefined
  const secrets = (team?.secretRequests?.[bot?.id ?? ''] ?? []).filter((r: { status?: string }) => r.status === 'pending')
  const connectorRequests = (team?.connectorRequests?.[bot?.id ?? ''] ?? []).filter((r: { status?: string }) => r.status === 'pending')
  const handoff = (team as { browserHolds?: Record<string, { callId?: string; reason?: string; note?: string }> } | null)?.browserHolds?.[bot?.id ?? '']
  const browserHold = handoff !== undefined && handoff.callId !== undefined ? { callId: handoff.callId, reason: handoff.reason, note: handoff.note } : undefined
  const btw = ((team as { btwCards?: Record<string, { id: string; partId?: string; question?: string; answer?: string; failure?: string }[]> } | null)?.btwCards?.[bot?.id ?? ''] ?? []).filter(card => card.partId === undefined || card.partId === sessionId)
  const roomWork = room !== undefined ? (team?.work?.rooms?.[room.id] ?? []) : []
  const roomMember = roomWork.find(member => member.sessionId !== undefined && activeTools?.[member.sessionId]) ?? roomWork[0]
  const doingPart = room !== undefined ? roomMember?.sessionId : sessionId
  const activeTool = doingPart !== undefined ? activeTools?.[doingPart] : undefined
  const running = doing !== undefined || roomWork.length > 0 || activeTool !== undefined
  const replies = room !== undefined
    ? roomWork.map(member => ({ sessionId: member.sessionId, name: team?.bots?.find(bot => bot.id === member.botId)?.name }))
    : [{ sessionId, name: undefined }]
  const waitingForReply = replies.flatMap(({ sessionId, name }) => {
    const status = sessionId ? team?.work?.replyWaits?.[sessionId] : undefined
    if (status !== 'waiting' && status !== 'retrying') return []
    if (status === 'waiting' && sessionId === doingPart && activeTool && !delegated) return []
    return [{ sessionId, name, status }]
  })
  // No turn runs, but work the part started goes on by itself (a CLI's background task,
  // a DSH subagent): the chat says so until its reply comes, as the session list marks
  // it Running and the team list counts it (bot-sessions.ts worksInBackground).
  const background = bot !== undefined && !running && worksInBackground(team, sessionId)
  // What that work is, task by task, whether a turn runs or not: the status line names
  // it and opens the list (chat/background-tasks.tsx). A host that does not list it
  // leaves the line as it was.
  const tasks = bot !== undefined ? partTasks(team?.work, sessionId) : []
  const doingBot = bot ?? (roomMember !== undefined ? team?.bots?.find(b => b.id === roomMember.botId) : undefined)
  const doingText = activeTool?.summary ?? activeTool?.name
    ?? (doing !== undefined ? workPhrase(inlineTool ? { ...doing, tool: inlineTool.name, target: inlineTool.text } : doing)
      : roomMember !== undefined ? `${doingBot?.name ?? ''} · ${workPhrase(roomMember)}` : '')
  const doingNote = activeTool?.summary ? activeTool.name : undefined
  const layout = chatLayout(team?.prefs?.layout, bot !== undefined)
  const conversation = layout === 'conversation'
  const width = Math.min(100, Math.max(50, team?.prefs?.width ?? 80))
  const flatWidth = Math.min(100, Math.max(50, team?.prefs?.flatWidth ?? 100))
  const [viewportWidth, setViewportWidth] = useState(() => Dimensions.get('window').width)
  const inset = conversation ? CONVERSATION_INSET : 12
  const chatWidth = Math.max(0, Math.min(viewportWidth - inset * 2, conversation ? CONVERSATION_WIDTH : viewportWidth))
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [menuText, setMenuText] = useState<string | null>(null)
  const [menuItem,setMenuItem]=useState<ChatItem|null>(null)
  const [readerText, setReaderText] = useState<string | null>(null)
  const [readerTitle, setReaderTitle] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [photos, setPhotos] = useState<{ sessionId: string; refs: ImageRef[]; index: number } | null>(null)
  // A group member's work sheet: the member and the turn it opened on. A host that does
  // not name its members' turns ('member-work') has nothing to open.
  const [workSheet, setWorkSheet] = useState<MemberWorkOpen | null>(boardMember ?? null)
  useEffect(() => { setWorkSheet(boardMember ?? null) }, [chatKey, boardMember])
  const memberWork = room !== undefined && hello?.capabilities?.includes('member-work') === true
  const canReadDelegated = bot !== undefined && !team?.readOnly && hello?.capabilities?.includes('delegated-tool-details') === true
  const [toolSheet, setToolSheet] = useState<{ chatKey: string; ref: DelegatedToolsRef } | null>(null)
  const openDelegatedTools = useCallback((ref: DelegatedToolsRef) => setToolSheet({ chatKey, ref }), [chatKey])
  const toolsRef = toolSheet?.chatKey === chatKey ? toolSheet.ref : null
  // The chat whose background tasks show in a sheet; it closes when the chat changes.
  const [taskSheet, setTaskSheet] = useState<string | null>(null)
  const openBackgroundTasks = useCallback(() => setTaskSheet(chatKey), [chatKey])
  const roomIdForWork = room?.id
  const openWork = useCallback((botId: string, at: Partial<LineWork>) => {
    if (roomIdForWork !== undefined) setWorkSheet({ roomId: roomIdForWork, botId, at })
  }, [roomIdForWork])
  // Save hands the file to the phone: the host sends its bytes, the app writes them
  // to a cache file, and the system share sheet lets Android put it in Downloads or
  // open it in a viewer. A refusal names the reason in the same line as file errors.
  const saveFile = useCallback((file: FileRef) => {
    setFileError(null)
    const targetSession = file.sessionId ?? sessionId
    const payload = file.attachmentId !== undefined
      ? { sessionId: targetSession, attachmentId: file.attachmentId }
      : { sessionId: targetSession, seq: file.seq, index: file.index }
    void (async () => {
      try {
        const saved = await downloadFile(call, payload)
        if (!(await Sharing.isAvailableAsync())) throw new Error(t('Saving to the device is not available on this phone'))
        await Sharing.shareAsync(saved.uri, { mimeType: saved.mime, dialogTitle: saved.name })
      } catch (failure) {
        const msg = (failure as { message?: string })?.message
        setFileError(msg ?? t('Could not save this file'))
      }
    })()
  }, [call, sessionId])
  const openFile = useCallback((file: { name: string; attachmentId?: string }) => {
    void call('file-text', { file }).then(result => {
      const read = result as { text?: string; truncated?: boolean } | string
      setReaderTitle(file.name)
      setReaderText(typeof read === 'string' ? read : read?.text ?? '')
    }, (failure: { code?: string; message?: string }) => setFileError(failure?.message ?? t('This file cannot be read here')))
  }, [call])
  // Keep disclosure callbacks stable for memoized rows.
  const toggles = useRef(new Map<string, () => void>())
  const toggleOf = (key: string) => {
    let toggle = toggles.current.get(key)
    if (toggle === undefined) { toggle = () => setOpenSteps(prev => ({ ...prev, [key]: !prev[key] })); toggles.current.set(key, toggle) }
    return toggle
  }
  const { onFeed, online } = useTeam()
  const hostId = computer?.hostDeviceId ?? ''
  const isFocused = useIsFocused()
  const focusedRef = useRef(isFocused)
  focusedRef.current = isFocused
  const latestAt = useMemo(() => {
    let max = bot?.lastAt ?? room?.lastAt ?? 0
    for (const item of page?.items ?? []) {
      if (typeof item.time === 'number' && Number.isFinite(item.time) && item.time > max) max = item.time
    }
    return max
  }, [bot?.lastAt, room?.lastAt, page?.items])
  useEffect(() => {
    if (isFocused && hostId !== '' && id !== '' && (bot !== undefined || room !== undefined) && latestAt > 0) {
      void markSeen(hostId, id, latestAt)
    }
  }, [isFocused, hostId, id, bot !== undefined, room !== undefined, latestAt])
  // Back online after a drop or opening a chat: read what was missed and reconcile team pending state.
  useEffect(() => { refreshTeam?.() }, [refreshTeam, chatKey])
  const active = online && isFocused
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) { void refresh(generation.current); refreshTeam?.() }
    wasActive.current = active
  }, [active, refresh, refreshTeam])
  const hasChatPending = question !== undefined || team?.views?.[sessionId] !== undefined || approvals.length > 0 || secrets.length > 0 || browserHold !== undefined
  const inlineTools = room === undefined && (page?.inlineTools === true || hello?.capabilities?.includes('chat-inline-tools') === true)
  useEffect(() => {
    if (onFeed === undefined) return
    const gen = generation.current
    return onFeed((event, data) => {
      if (generation.current !== gen) return
      if (event === 'room' && room !== undefined && data?.roomId === room.id) { void refresh(gen); if (hasChatPending) refreshTeam?.() }
      if (event === 'chat-timeline' && inlineTools && focusedRef.current && data?.sessionId === sessionId) void refresh(gen)
      if (event === 'message' && data?.sessionId === sessionId) {
        const item = data.item
        if (item !== undefined) {
          if (!inlineTools) setPageState(prev => prev.key !== chatKey || prev.page === null || prev.page.items.some(it => it.seq !== undefined && it.seq === item.seq)
            ? prev
            : { ...prev, page: { ...prev.page, items: [...prev.page.items, item] } })
          if (focusedRef.current && hostId !== '' && id !== '' && typeof item.time === 'number' && Number.isFinite(item.time) && item.time > 0) {
            void markSeen(hostId, id, item.time)
          }
        }
        // Settled assistant blocks share a seq. Their single snapshot also
        // replaces the streamed rows, in order, without an optimistic echo.
        if (!inlineTools || item?.kind !== 'bot') void refresh(gen)
        if (hasChatPending) refreshTeam?.()
      }
    })
  }, [onFeed, room, sessionId, refresh, refreshTeam, hasChatPending, id, hostId, inlineTools])
  // Bubble caps in px — RN cannot parse CSS min(). Narrow phone screens ignore the
  // desktop's wide-window column slider so bubbles do not waste a third of the screen;
  // group rows reserve 30px (22px avatar + 8px gap) on the left.
  const narrow = chatWidth < 520
  const roomOffset = room !== undefined && layout === 'bubble' ? 30 : 0
  const botSpan = Math.max(0, chatWidth - roomOffset)
  const botMax = layout === 'bubble'
    ? Math.max(0, Math.round(Math.min(botSpan * (narrow ? 0.93 : width / 100), botSpan - (narrow ? 8 : 40))))
    : Math.round(chatWidth * (narrow ? 1 : flatWidth / 100))
  const userMax = Math.round(chatWidth * (narrow ? 0.86 : width / 100))

  // Sending: the message shows at once and the composer clears; photos travel one
  // by one, then the message names them. It stays until the chat shows it back.
  const pending = useSyncExternalStore(subscribeOutbox, () => outboxOf(chatKey))
  const deliver = useCallback(async (key: string, entry: Outgoing) => {
    const localId = entry.item.localId!
    const mark = (local: ChatItem['local'], known?: Set<string>) => setOutbox(key, list => list.map(o => o.item.localId === localId ? { ...o, item: { ...o.item, local }, known: known ?? o.known } : o))
    mark('sending')
    try {
      const images: string[] = []
      for (const photo of entry.photos) images.push(((await call('stage-image', { mediaType: photo.mediaType, data: photo.data })) as { id: string }).id)
      // A delayed upload belongs to the part where the message was composed.
      if (key !== latestKey.current) { mark('failed'); return }
      const kept = pages.get(key)
      const priorKeys = new Set(keysOf([...(kept?.older ?? []), ...(kept?.page.items ?? [])]))
      const { endpoint, payload } = chatSubmission({ sessionId: entry.sessionId, requestId: localId, text: entry.text,
        ...(supportsSendMode ? entry.delivery : undefined), ...(images.length > 0 ? { images } : {}) }, entry.references)
      await call(endpoint, payload)
      mark('sending', priorKeys)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      if (key === latestKey.current) void latest.current(generation.current)
    } catch (failure) {
      mark('failed')
      if (key === latestKey.current) setLoadError(failure instanceof Error ? failure.message : String(failure))
    }
  }, [call, supportsSendMode])
  const [goalPanel, setGoalPanel] = useState<string | null>(null)
  const canUseGoals = hello?.capabilities.includes('bot-goals') === true
  const botGoal = team?.botGoals?.[sessionId]
  const goalWaitReason = botGoal && (team?.botGoalWaits === undefined ? botGoal.reason : team.botGoalWaits[botGoal.id])
  const goalOwner = team?.bots.find(item => item.id === bot?.id)
  const canWriteGoal = !team?.readOnly && (goalOwner?.sessionId === sessionId || goalOwner?.openParts?.some(part => part.sessionId === sessionId) === true)
  const latestKey = useRef(chatKey)
  latestKey.current = chatKey
  const send = async (text: string, photos: Photo[], references: ConversationChoice[], delivery?: ChatSendMode) => {
    if (sessionReadOnly || team?.readOnly) return
    const goal = bot && /^\/goal(?:\s+([\s\S]*))?$/iu.exec(text)
    if (goal && bot) {
      if (!canUseGoals || photos.length) {
        setLoadError(t(canUseGoals ? 'Send goal attachments in a separate message.' : 'Update the Godbot host to use Bot goals.'))
        return
      }
      try {
        setLoadError(null)
        if (goal[1]?.trim()) await call('bot-goal-command', { botId: bot.id, sessionId, input: goal[1], requestId: Date.now() + '-' + Math.random() })
        refreshTeam?.()
        if (latestKey.current === chatKey) setGoalPanel(chatKey)
      } catch (failure) {
        if (latestKey.current === chatKey) setLoadError(failure instanceof Error ? failure.message : String(failure))
      }
      return
    }
    const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const preview = [text, ...references.map(ref => `↳ ${ref.botName} · ${ref.title}`)].filter(Boolean).join('\n')
    const entry: Outgoing = { text, references, photos, sessionId, delivery, item: { kind: 'user', text: preview,
      local: 'sending', localId, time: Date.now(), ...(photos.length > 0 ? { localImages: photos.map(photo => photo.uri) } : {}) } }
    setOutbox(chatKey, list => [...list, entry])
    // Once the new row is laid out, bring the latest messages into view.
    setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60)
    void deliver(chatKey, entry)
  }
  const retry = useCallback((localId: string, discard?: boolean) => {
    const entry = outboxOf(chatKey).find(o => o.item.localId === localId)
    if (entry === undefined) return
    if (discard === true) { setOutbox(chatKey, list => list.filter(o => o !== entry)); return }
    if (sessionReadOnly || team?.readOnly) return
    setLoadError(null)
    void deliver(chatKey, entry)
  }, [chatKey, deliver, sessionReadOnly, team?.readOnly])
  const stop = () => {
    if (room !== undefined) void call('stop-room-work', { roomId: room.id }).catch(() => {})
    else if (bot !== undefined) void call('stop-chat', { botId: bot.id, sessionId }).catch(() => {})
  }

  // Chronological rows (oldest first) with stable keys and the desktop's time stamps.
  const items = useMemo(() => joinChatItems(older, page?.items ?? []), [page, older])
  const queue = supportsQueue && page?.queue?.sessionId === sessionId ? page.queue : undefined
  // Each host receipt names the original send, even for two identical messages.
  useEffect(() => {
    if (pending.length === 0) return
    const keys = keysOf(items)
    const received = new Set(queue?.items.map(row => row.source.rpcId))
    for (const item of items) if (item.requestId) received.add(item.requestId)
    const shown = pending.filter(o => received.has(o.item.localId!) || (!supportsQueue && o.known !== undefined &&
      items.some((item, index) => !o.known!.has(keys[index]) && sameMessage(item, o.item))))
    if (shown.length > 0) setOutbox(chatKey, list => list.filter(o => !shown.includes(o)))
  }, [items, pending, chatKey, queue, supportsQueue])
  // `workRows`: the group replies that carry the way into their turn's process.
  const { groupedRows, workRows } = useMemo(() => {
    const all = [...items, ...pending.map(o => o.item)]
    const keys = keysOf(all)
    const entries = room !== undefined ? processEntries(all) : []
    return {
      groupedRows: groupToolRows(all.map((item, index) => ({
        item, key: keys[index], stamp: room !== undefined || item.local !== undefined ? undefined : stampOf(all, index, conversation),
      }))),
      workRows: new Set(keys.filter((_, index) => entries[index])),
    }
  }, [items, pending, room !== undefined, conversation])
  // Expanded tool cards remain list rows, so long runs use the same windowing
  // as the rest of the inverted transcript.
  const rows = useMemo(() => groupedRows.flatMap(row =>
    'tools' in row && toolGroupOpen(row, openSteps) ? [row, ...row.tools] : [row]).reverse(), [groupedRows, openSteps])
  // Group rows show each member's name, color and mark; a team refresh that changes
  // none of these keeps the same map, so the rows are not drawn again.
  const memberKey = JSON.stringify((team?.bots ?? []).map(entry => [entry.id, entry.name, entry.color, entry.avatar?.shape, entry.avatar?.imageRef ?? entry.avatar?.image?.length]))
  const botsById = useMemo(() => new Map((team?.bots ?? []).map(entry => [entry.id, entry])), [memberKey])
  const canStop = room !== undefined ? roomWork.length > 0 : running
  const inRoom = room !== undefined
  const admin = room?.admin
  const openBoardItem = useCallback((workItemId: string) => navigation.navigate('WorkBoard', { id: workItemId }), [navigation])

  const renderRow = useCallback<ListRenderItem<ChatRow>>(({ item: row }) => {
    if ('tools' in row) return <ToolGroupCard tools={row.tools} p={p} conversation={conversation} open={toolGroupOpen(row, openSteps)}
      onToggle={() => setOpenSteps(prev => ({ ...prev, [row.key]: !toolGroupOpen(row, prev) }))} />
    const { item } = row
    return (
      <ErrorBoundary inline>
        <Item stamp={row.stamp} author={inRoom && item.botId !== undefined ? botsById.get(item.botId) : undefined} admin={inRoom && item.botId !== undefined && item.botId === admin}
          item={item} p={p} layout={layout} maxWidth={item.kind === 'bot' || item.kind === 'post' ? botMax : userMax} inRoom={inRoom} sessionId={sessionId}
          onLongPress={text=>{setMenuItem(item);setMenuText(text)}} onOpenFile={openFile} onSaveFile={saveFile} onRetry={retry} open={openSteps[row.key]} onToggle={toggleOf(row.key)}
          onOpenWork={memberWork ? openWork : undefined} showWork={workRows.has(row.key)} onOpenBoardItem={openBoardItem}
          onOpenDelegatedTools={canReadDelegated ? openDelegatedTools : undefined} />
      </ErrorBoundary>
    )
  }, [inRoom, botsById, admin, p, layout, conversation, botMax, userMax, sessionId, openFile, saveFile, retry, openSteps, memberWork, openWork, workRows, openBoardItem, canReadDelegated, openDelegatedTools])

  const empty = page !== null && rows.length === 0
  const failover = bot?.failoverHistory?.find(row => row.sessionId === sessionId)
  const agentRoute = team?.agentRoutes !== undefined ? team.agentRoutes[sessionId]
    : page?.sessionId === sessionId ? page?.agentRoute : undefined
  const scheduleSession = boardPart ?? bot?.sessionId ?? room?.sessionId ?? page?.sessionId ?? id
  return (
    <PhotoViewerCtx.Provider value={setPhotos}>
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={KEYBOARD_GAP - insets.bottom} style={[styles.screen, { backgroundColor: p.main }]}>
      {header}
      {bot && !gone && hello?.capabilities?.includes('bot-deliveries')
        ? <BotDeliveries key={chatKey} botId={bot.id} sessionId={sessionId} /> : null}
      {failover && <FailoverActivity row={failover} navigation={navigation} />}
      {bot && !gone && hello?.capabilities.includes('agent-routing') === true ?
        <AgentRouteBar key={chatKey} bot={bot} sessionId={sessionId} route={agentRoute}
          writable={online && !team?.readOnly && !sessionReadOnly && !running && !background} /> : null}
      {room !== undefined && (room as { goal?: Goal }).goal ? <GoalBar goal={(room as { goal?: Goal }).goal!} p={p} /> : null}
      <View style={styles.list} onLayout={event => setViewportWidth(event.nativeEvent.layout.width)}>
        {gone
          ? <Text style={[type.caption, { color: p.ink3, textAlign: 'center', marginTop: 24 }]}>{t('No messages yet')}</Text>
          : page === null && loadError !== null
            ? <View style={{ alignItems: 'center', marginTop: 24 }}>
                <Text style={[type.caption, { color: p.ink3, textAlign: 'center' }]}>{loadError}</Text>
                <Text accessibilityRole="button" style={[type.caption, { color: p.accent, marginTop: 8 }]} onPress={() => { setLoadError(null); void refresh(generation.current) }}>{t('Retry')}</Text>
              </View>
          : page === null || chatWidth <= 0
            ? <ActivityIndicator style={styles.loading} color={p.accent} />
            : <FlatList
                ref={list}
                inverted
                data={rows}
                keyExtractor={row => row.key}
                renderItem={renderRow}
                extraData={openSteps}
                contentContainerStyle={conversation ? styles.conversationContent : styles.listContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
                initialNumToRender={14}
                maxToRenderPerBatch={10}
                windowSize={11}
                onEndReached={() => void loadMore()}
                onEndReachedThreshold={0.6}
                // Offset zero on an inverted list follows incoming rows. Anchoring
                // the old first row here can push a whole burst of calls offscreen.
                maintainVisibleContentPosition={position === 'latest' ? undefined : historyAnchor}
                onScrollBeginDrag={() => { pendingRestore.current = 0 }}
                onContentSizeChange={() => {
                  const saved = pendingRestore.current
                  if (saved > 0 && rows.length > 0) {
                    pendingRestore.current = 0
                    list.current?.scrollToOffset({ offset: saved, animated: false })
                  }
                }}
                onScroll={event => {
                  const y = event.nativeEvent.contentOffset.y
                  keepScrollOffset(chatKey, y)
                  setPosition(scrollPosition(y))
                  if (y <= 80 && unreadBelow > 0) setUnreadBelow(0)
                }}
                scrollEventThrottle={100}
                ListHeaderComponent={inlineTools ? undefined : <Streaming key={sessionId} sessionId={sessionId} p={p} layout={layout} maxWidth={botMax} inRoom={inRoom} />}
                ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ marginVertical: 12 }} color={p.ink3} /> : undefined}
              />}
        {empty && !gone ? <EmptyChat bot={bot} room={room} bots={team?.bots ?? []} p={p} dark={dark} /> : null}
        {awayFromLatest || unreadBelow > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('Latest messages')}
            onPress={() => { setUnreadBelow(0); keepScrollOffset(chatKey, 0); list.current?.scrollToOffset({ offset: 0, animated: true }) }}
            style={[unreadBelow > 0 ? styles.toLatestPill : styles.toLatest, { backgroundColor: unreadBelow > 0 ? p.accent : p.card, borderColor: unreadBelow > 0 ? p.accent : p.line2 }, shadow(2)]}>
            {unreadBelow > 0 ? <Text style={[type.caption, { color: p.accentInk, fontWeight: '600' }]}>{t('{count} new', { count: unreadBelow })}</Text> : null}
            <ArrowDownIcon size={16} color={unreadBelow > 0 ? p.accentInk : p.ink2} />
          </Pressable>
        ) : null}
      </View>
      {bot?.blocked !== undefined ? <BlockedCard bot={bot} p={p} /> : null}
      {bot !== undefined ? <ComputerCards bot={bot} p={p} /> : null}
      {waitingForReply.map(({ sessionId, name, status }) =>
        <Text key={sessionId} testID={`reply-${status}`} accessibilityLiveRegion="polite"
          style={[type.small, { color: p.ink2, textAlign: 'center', marginHorizontal: 16, marginBottom: 4 }]}>
          {name ? `${name} · ` : ''}{t(status === 'retrying' ? 'Retrying the reply…' : 'The reply is taking longer than usual.')}
        </Text>)}
      {delegated ? <DelegatedProgressRow work={delegated} p={p}
        onOpenTools={canReadDelegated && delegated.canInspect && sessionId
          ? () => openDelegatedTools({ botId: bot.id, sessionId, turn: delegated.turn }) : undefined} />
        : running && doingBot ? (memberWork && roomMember !== undefined && workAt(roomMember) !== undefined
          ? <ActionRow bot={doingBot} doing={doingText} note={doingNote} p={p} dark={dark} conversation={conversation}
            onPress={() => openWork(roomMember.botId, workAt(roomMember) ?? {})} />
          : <ActionRow bot={doingBot} doing={doingText} p={p} dark={dark} conversation={conversation}
            note={doingNote ?? (tasks.length > 0 ? t('{count} background tasks', { count: tasks.length }) : undefined)}
            onPress={tasks.length > 0 ? openBackgroundTasks : undefined} actionLabel={t('View background tasks')} testID="background-tasks-capsule" />)
        : background && bot !== undefined ? <ActionRow bot={bot} doing={t('Working in the background')} p={p} dark={dark} conversation={conversation}
          note={tasks.length > 0 ? backgroundSummary(tasks, t) : t('Replies when done')}
          onPress={tasks.length > 0 ? openBackgroundTasks : undefined} actionLabel={t('View background tasks')} testID="background-tasks-capsule" /> : null}
      {bot && canUseGoals && (canWriteGoal || botGoal) ? <BotGoalCard key={`goal:${chatKey}`}
        botId={bot.id} sessionId={sessionId} goal={botGoal} waitReason={goalWaitReason} canWrite={canWriteGoal}
        open={goalPanel === chatKey} onOpen={() => setGoalPanel(chatKey)} onClose={() => setGoalPanel(null)}
        refresh={() => refreshTeam?.()} call={call} p={p} /> : null}
      {id && !gone ? <AutomationPanel key={`schedules:${chatKey}:${scheduleSession}`} navigation={navigation}
        conversation={{ id, sessionId: scheduleSession, readOnly: sessionReadOnly }} /> : null}
      <Dock question={question} sessionId={sessionId} approvals={approvals} secrets={secrets} connectorRequests={connectorRequests} botName={bot?.name}
        originOf={askedIn => (bot !== undefined && room === undefined ? cardOrigin(bot, team, askedIn, sessionId) : undefined)}
        onOpenConversation={head => { if (bot !== undefined) void call('bot-open-part', { botId: bot.id, sessionId: head }).catch(() => refreshTeam?.()) }}
        onOpenConnector={connectorId => { if (connectorCanConnectOnMobile(connectorId)) navigation.navigate('Settings', { screen: 'Connectors', params: { focusId: connectorId }, initial: false }) }} btw={btw} handoff={browserHold} view={team?.views?.[sessionId]} call={call} p={p} expanded={expandedKey} onExpand={setExpandedKey} />
      {fileError ? <Text style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]} accessibilityRole="alert">{fileError}</Text> : null}
      {page !== null && loadError !== null ? <Text style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4, marginHorizontal: 16 }]} accessibilityRole="alert">{loadError}</Text> : null}
      {boardReference && page && !anchoredItems(items, boardMessage, boardTurn).length
        ? <Text accessibilityRole="text" style={{paddingHorizontal:12,color:p.ink2}}>{t(boardMessage == null && boardTurn == null
          ? 'This record identifies the conversation only.' : 'The linked message is unavailable.')}</Text> : null}
      {queue && queue.items.length > 0 && !gone ? <MessageQueue key={`queue:${chatKey}`} queue={queue} writable={online && !sessionReadOnly && !team?.readOnly}
        onSteer={itemId => call('chat-queue-steer', { sessionId: queue.sessionId, itemId })}
        onUpdate={supportsQueueUpdate ? (itemId, action) => call('chat-queue-update', { sessionId: queue.sessionId, itemId, action }) : undefined}
        refresh={async () => { if (latestKey.current === chatKey) await refresh(generation.current) }} /> : null}
      {online && hello && !supportsQueue && running && !sessionReadOnly && !team?.readOnly ?
        <Text style={[type.caption, { color: p.ink2, marginHorizontal: 16 }]}>{t('Update the Godbot host to see queued messages and use Send now.')}</Text> : null}
      {boardPart && sessionReadOnly ? <Text style={{padding:12,color:p.ink2}}>{t('Read only')}</Text> : sessionReadOnly || team?.readOnly ? (
        <View style={{ marginHorizontal: 12, marginBottom: Math.max(insets.bottom, 10), padding: 10, gap: 8, borderRadius: 12, backgroundColor: p.card, flexDirection: 'row', alignItems: 'center' }}>
          <Text accessibilityRole="alert" style={[type.caption, { color: p.ink2, flex: 1 }]}>
            {team?.readOnly || t('This session is still running. Wait for it to finish, or stop it.')}
          </Text>
          {team?.readOnly ? null : (
            <Pressable accessibilityRole="button" onPress={stop} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 }}>
              <Text style={[type.small, { color: p.accent }]}>{t('Stop')}</Text>
            </Pressable>
          )}
        </View>
      ) : <Composer key={chatKey} name={bot?.name ?? room?.name ?? ''} conversation={conversation} running={running} canStop={canStop}
        draftKey={chatKey} loadReferences={bot && !room && online && hello ? loadReferences : undefined}
        sendTarget={supportsSendMode && bot !== undefined ? queue : undefined}
        canAttach={hello?.capabilities?.includes('send-images') === true} bots={mentionBots} everyone={room !== undefined && mentionBots.length > 1}
        localName={computer?.name || t('This workbench')} sections={team?.sections} loadDirectory={room === undefined && online ? loadMentionDirectory : undefined}
        onSend={send} onStop={stop} p={p} />}
      <Actions visible={menuText !== null} text={menuText ?? ''} p={p}
        onWork={hello?.capabilities.includes('work-board-v1') && !team?.readOnly && menuItem && ['user','bot','post'].includes(menuItem.kind) && (menuItem.seq??menuItem.id)!=null ? ()=>{
          const origin={botId:bot?.id,roomId:room?.id,sessionId:menuItem.sessionId??sessionId,messageId:String(menuItem.seq??menuItem.id),turnId:menuItem.turn}
          navigation.navigate('WorkBoard',{seed:{title:(menuText??'').slice(0,160),origin}});setMenuText(null)
        }:undefined}
        onClose={() => setMenuText(null)}
        onSelect={() => { setReaderTitle(null); setReaderText(menuText); setMenuText(null) }} />
      <Modal visible={readerText !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setReaderText(null)}>
        <View style={[styles.reader, { backgroundColor: p.main }]}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 24, paddingBottom: 100 }}>
            {readerTitle !== null ? <Text style={[type.caption, { color: p.ink3, marginBottom: 10 }]}>{readerTitle}</Text> : null}
            <Text selectable style={[type.bubble, { color: p.ink, fontFamily: readerTitle === null || readerTitle.match(/\.(md|markdown|txt)$/i) ? undefined : 'monospace' }]}>{readerText ?? ''}</Text>
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={() => setReaderText(null)} style={[styles.readerClose, { backgroundColor: p.card, borderColor: p.line, bottom: insets.bottom + 16 }]}>
            <Text style={[type.settingsRow, { color: p.accent }]}>{t('Done')}</Text>
          </Pressable>
        </View>
      </Modal>
      <PhotoViewer open={photos} onClose={() => setPhotos(null)} />
      {memberWork ? <MemberWorkSheet open={workSheet} onClose={() => setWorkSheet(null)} onSwitch={setWorkSheet} onOpenBoardItem={openBoardItem} /> : null}
      {canReadDelegated && toolsRef ? <DelegatedToolsSheet key={JSON.stringify([toolsRef.sessionId, toolsRef.turn])}
        target={toolsRef} onClose={() => setToolSheet(null)} /> : null}
      {taskSheet === chatKey && bot !== undefined && sessionId ? <BackgroundTasksSheet key={sessionId} sessionId={sessionId}
        onClose={() => setTaskSheet(null)} /> : null}
    </KeyboardAvoidingView>
    </PhotoViewerCtx.Provider>
  )
}

// A chat with nothing in it yet: who it is with, large, where the messages will be.
function EmptyChat({ bot, room, bots, p, dark }: { bot?: Bot; room?: Room; bots: Bot[]; p: ReturnType<typeof useTheme>['p']; dark: boolean }) {
  return (
    <View pointerEvents="none" style={styles.empty}>
      {bot !== undefined ? <Avatar bot={bot} dark={dark} size={64} ring={p.main} /> : room !== undefined ? <RoomAvatar room={room} bots={bots} dark={dark} size={64} ring={p.main} /> : null}
      <Text style={[type.settingsRow, { color: p.ink, fontWeight: '600', marginTop: 12 }]} numberOfLines={1}>{bot?.name ?? room?.name ?? ''}</Text>
      {bot?.role ? <Text style={[type.small, { color: p.ink3, marginTop: 2 }]} numberOfLines={1}>{bot.role}</Text> : null}
      <Text style={[type.caption, { color: p.ink3, marginTop: 10 }]}>{t('No messages yet')}</Text>
    </View>
  )
}

// As on the desktop, each user message has a stamp. Bubble and Flat also show
// the time after a run of one Bot's replies.
function stampOf(items: ChatItem[], index: number, conversation: boolean): string | undefined {
  const item = items[index]
  if (typeof item.time !== 'number') return undefined
  if (item.kind === 'user') return messageClock(item.time)
  if (conversation || (item.kind !== 'bot' && item.kind !== 'post')) return undefined
  const next = items[index + 1]
  if (next !== undefined && (next.kind === 'bot' || next.kind === 'post') && (next.name ?? '') === (item.name ?? '')) return undefined
  return messageClock(item.time)
}

// A group's goal, as the desktop's goal island (goal.js goalView) shows it: the goal
// and the stage it is at, the stage bar, and on a tap every stage with its state.
interface Goal { status?: string; idle?: boolean; title?: string; current?: number; stages?: { title?: string; status?: string; tasks?: { status?: string }[] }[] }
const REPORTED = new Set(['reported', 'done'])
const RUNNING = new Set(['active', 'paused'])
function GoalBar({ goal, p }: { goal: Goal; p: ReturnType<typeof useTheme>['p'] }) {
  const [open, setOpen] = useState(false)
  const stages = goal.stages ?? []
  const at = goal.current ?? 0
  const current = RUNNING.has(goal.status ?? '') ? stages[at] : undefined
  const checking = current !== undefined && (current.tasks ?? []).every(task => REPORTED.has(task.status ?? ''))
  const number = goal.status === 'drafting' ? undefined : goal.status === 'stopped' ? stages.filter(stage => stage.status === 'passed').length : current !== undefined ? at + 1 : stages.length
  const label = goal.status === 'drafting' ? t('Aligning the goal with you')
    : goal.status === 'stopped' ? t('Stopped')
      : goal.status === 'complete' ? t('Goal reached')
        : goal.status === 'paused' ? (current ? t('Paused · {title}', { title: current.title ?? '' }) : t('Paused'))
          : goal.idle === true ? (current ? t('Waiting for you · {title}', { title: current.title ?? '' }) : t('Waiting for you'))
            : current === undefined ? t('Final check')
              : checking ? t('Checking · {title}', { title: current.title ?? '' }) : current.title ?? ''
  const segment = (i: number) => stages[i].status === 'passed' ? p.green : i === at && RUNNING.has(goal.status ?? '') ? p.accent : p.line
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(on => !on)}
      style={[styles.goal, { backgroundColor: p.card, borderColor: p.line }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[type.settingsRow, { color: p.ink, fontWeight: '600', flex: 1 }]} numberOfLines={1}>{goal.title ?? ''}</Text>
        {number !== undefined ? <Text style={[type.caption, { color: p.ink3 }]}>{`${number}/${stages.length}`}</Text> : null}
      </View>
      <Text style={[type.small, { color: p.ink2, marginTop: 2 }]} numberOfLines={open ? undefined : 1}>{label}</Text>
      {stages.length > 0 ? <View style={{ flexDirection: 'row', gap: 3, marginTop: 8 }}>{stages.map((_, i) => <View key={i} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: segment(i) }} />)}</View> : null}
      {open ? stages.map((stage, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Text style={[type.small, { color: p.ink3, minWidth: 18, fontVariant: ['tabular-nums'] }]}>{i + 1}</Text>
          <Text style={[type.small, { color: stage.status === 'passed' ? p.ink3 : p.ink, flex: 1, minWidth: 0 }]}>{stage.title ?? ''}</Text>
          {stage.status === 'passed' ? <Text style={{ color: p.green, fontSize: 13 }}>✓</Text> : null}
        </View>
      )) : null}
    </Pressable>
  )
}

// Computer use (computer.js): a Bot's ask to use an app, answered Deny / This time /
// Always, and a bar with Stop while it holds the computer.
function ComputerCards({ bot, p }: { bot: Bot; p: ReturnType<typeof useTheme>['p'] }) {
  const { team, call } = useTeam()
  const [error, setError] = useState<string | null>(null)
  const live = (team as { computerLive?: { bots?: Record<string, { state?: string; app?: string }>; asks?: Record<string, { id: string; botId: string; appName?: string }> } } | null)?.computerLive
  const asks = Object.values(live?.asks ?? {}).filter(ask => ask.botId === bot.id)
  const control = live?.bots?.[bot.id]
  const acting = control !== undefined && control.state !== undefined && control.state !== 'idle'
  const act = (endpoint: string, body: Record<string, unknown>) => { call(endpoint, body).then(() => setError(null), (failure: Error) => setError(failure?.message ?? String(failure))) }
  if (asks.length === 0 && !acting) return null
  return (
    <View>
      {asks.map(ask => (
        <View key={ask.id} style={[styles.blocked, { backgroundColor: p.card, borderColor: p.line }]}>
          <Text style={[type.settingsRow, { color: p.ink }]}>{t('Allow {name} to use {app}?', { name: bot.name, app: ask.appName ?? '' })}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <Pressable accessibilityRole="button" onPress={() => act('computer-app-answer', { id: ask.id, answer: 'deny' })} style={[styles.fix, { backgroundColor: p.hover }]}><Text style={{ color: p.ink }}>{t('Deny')}</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => act('computer-app-answer', { id: ask.id, answer: 'once' })} style={[styles.fix, { backgroundColor: p.hover }]}><Text style={{ color: p.ink }}>{t('This time')}</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => act('computer-app-answer', { id: ask.id, answer: 'always' })} style={[styles.fix, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{t('Always')}</Text></Pressable>
          </View>
        </View>
      ))}
      {acting ? (
        <View style={[styles.blocked, { backgroundColor: p.card, borderColor: p.line, flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }]}>
          <Text style={[type.small, { color: p.ink, flex: 1 }]} numberOfLines={1}>{control?.app ? `${t('Computer use')} · ${control.app}` : t('Computer use')}</Text>
          <Pressable accessibilityRole="button" onPress={() => act('computer-stop', { botId: bot.id })} style={[styles.fix, { backgroundColor: p.hover, minHeight: 36 }]}><Text style={{ color: p.danger }}>{t('Stop')}</Text></Pressable>
        </View>
      ) : null}
      {error ? <Text style={[type.small, { color: p.danger, marginHorizontal: 16, marginBottom: 6 }]}>{error}</Text> : null}
    </View>
  )
}

// The desktop's repair card (turn-error.js) for a failure only the user can fix: what
// went wrong, by DSH's failure code, and the way to the fix.
function failureText(code: string, name: string, provider: string, status?: number): string {
  switch (code) {
    case 'MISSING_CREDENTIAL': return t("{name}'s model has no API key yet.", { name })
    case 'INVALID_CREDENTIAL': return t('This API key is not in the right format.')
    case 'AUTH': return status === undefined ? t('{provider} did not accept the current API key.', { provider }) : t('{provider} did not accept the current API key ({status}).', { provider, status })
    case 'QUOTA': return status === undefined ? t('{provider} is out of balance or quota.', { provider }) : t('{provider} is out of balance or quota ({status}).', { provider, status })
    case 'ACCOUNT_QUOTA': return t('The DeepSeek account balance is too low.')
    case 'ACCOUNT_SIGN_IN_REQUIRED': case 'ACCOUNT_SIGNED_OUT': case 'ACCOUNT_TOKEN_INVALID': return t('The DeepSeek account sign-in has expired.')
    // A local agent CLI on the computer (the desktop's turn-error.js says the same).
    case 'LOCAL_AGENT_SIGNIN': return t('{agent} is not signed in, or its sign-in has expired.', { agent: provider })
    case 'LOCAL_AGENT_QUOTA': return t('{agent} is out of usage or quota for now.', { agent: provider })
    case 'LOCAL_AGENT_MISSING': return t('{agent} is not installed on this computer.', { agent: provider })
    case 'LOCAL_AGENT_EXIT': return t('{agent} stopped before this turn finished.', { agent: provider })
    default: return t('This turn failed.')
  }
}

function BlockedCard({ bot, p }: { bot: Bot; p: ReturnType<typeof useTheme>['p'] }) {
  const navigation = useNavigation<any>()
  const { team, hello } = useTeam()
  const [signing, setSigning] = useState(false)
  const blocked = bot.blocked!
  const named = (team?.models ?? []).find(model => model.ref.split('/')[0] === blocked.provider)?.providerName
  const local = blocked.code.startsWith('LOCAL_AGENT_') && blocked.provider !== undefined
  const provider = local ? agentNameOf(blocked.provider!, named) : named ?? blocked.provider ?? ''
  const key = ['MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'AUTH'].includes(blocked.code)
  const topUp = blocked.code === 'QUOTA' && blocked.provider === 'deepseek-official' || blocked.code === 'ACCOUNT_QUOTA'
  // A signed-out CLI on the computer: Claude Code and Codex sign in from here.
  const place = blocked.code === 'LOCAL_AGENT_SIGNIN' ? signInPlace(blocked.provider, hello?.capabilities) : null
  return (
    <View style={[styles.blocked, { backgroundColor: p.card, borderColor: p.line }]} accessibilityRole="alert">
      <Text style={[type.settingsRow, { color: p.ink }]}>{failureText(blocked.code, bot.name, provider, blocked.status)}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        {key ? <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Settings', { screen: 'GodbotAgent', initial: false, params: { provider: blocked.provider } })} style={[styles.fix, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{blocked.code === 'MISSING_CREDENTIAL' ? t('Enter API key') : t('Enter the key again')}</Text></Pressable> : null}
        {topUp ? <Pressable accessibilityRole="button" onPress={() => void Linking.openURL('https://platform.deepseek.com/top_up')} style={[styles.fix, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{t('Top up ↗')}</Text></Pressable> : null}
        {place === 'phone' && !signing ? <Pressable testID="local-sign-in-open" accessibilityRole="button" onPress={() => setSigning(true)} style={[styles.fix, { backgroundColor: p.accent }]}><Text style={{ color: p.accentInk, fontWeight: '600' }}>{t('Sign in')}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" onPress={() => navigation.navigate('BotDetails', { botId: bot.id })} style={[styles.fix, { backgroundColor: p.hover }]}><Text style={{ color: p.ink }}>{t('Pick another model')}</Text></Pressable>
      </View>
      {place === 'computer' ? <Text style={[type.small, { color: p.ink2, marginTop: 8 }]}>{t('{agent} signs in in a terminal: sign it in from Godbot on the computer.', { agent: provider })}</Text> : null}
      {place === 'update-godbot' ? <Text style={[type.small, { color: p.ink2, marginTop: 8 }]}>{t('Update Godbot on the computer to sign in {agent} from the phone.', { agent: provider })}</Text> : null}
      {place === 'phone' && signing ? <LocalSignIn botId={bot.id} botName={bot.name} route={blocked.provider!} agent={provider} p={p} /> : null}
    </View>
  )
}

// The turn being streamed by the model, per attempt id. It holds its own state so a
// token redraws this one bubble, not the whole chat; the real item lands with the
// 'message' event when the turn's text is saved.
function Streaming({ sessionId, p, layout, maxWidth, inRoom }: { sessionId: string; p: ReturnType<typeof useTheme>['p']; layout: ChatLayout; maxWidth: number; inRoom: boolean }) {
  const { onFeed } = useTeam()
  const [text, setText] = useState('')
  useEffect(() => {
    if (onFeed === undefined) return
    const attempts = new Map<string, string>()
    return onFeed((event, data) => {
      if (event !== 'stream' || data?.sessionId !== sessionId) return
      if (data.phase === 'start') attempts.set(data.attemptId, '')
      else if (typeof data.text === 'string') attempts.set(data.attemptId, (attempts.get(data.attemptId) ?? '') + data.text)
      else if (data.phase === 'end') attempts.delete(data.attemptId)
      // Each attempt is its own reply part; the saved message shows them as separate bubbles.
      setText([...attempts.values()].filter(part => part !== '').join('\n\n'))
    })
  }, [onFeed, sessionId])
  return text === '' ? null : <Item item={{ kind: 'bot', text }} p={p} layout={layout} maxWidth={maxWidth} inRoom={inRoom} sessionId={sessionId} />
}

const type = { caption: { fontSize: 12, lineHeight: 16 }, small: { fontSize: 13, lineHeight: 18 }, bubble: { fontSize: 16, lineHeight: 24 }, settingsRow: { fontSize: 16, lineHeight: 22 } }
const styles = StyleSheet.create({
  screen: { flex: 1 },
  loading: { flex: 1 },
  list: { flex: 1 },
  listContent: { paddingVertical: 8, paddingHorizontal: 12 },
  conversationContent: { alignSelf: 'center', width: '100%', maxWidth: CONVERSATION_WIDTH + 2 * CONVERSATION_INSET,
    paddingHorizontal: CONVERSATION_INSET, paddingTop: 8, paddingBottom: 24 },
  reader: { flex: 1 },
  empty: { position: 'absolute', left: 24, right: 24, top: '28%', alignItems: 'center' },
  toLatest: { position: 'absolute', right: 14, bottom: 10, width: 38, height: 38, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  toLatestPill: { position: 'absolute', right: 14, bottom: 10, height: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 6 },
  goal: { marginHorizontal: 12, marginBottom: 6, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  blocked: { marginHorizontal: 12, marginBottom: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  fix: { minHeight: 40, borderRadius: 20, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  readerClose: { position: 'absolute', bottom: 30, alignSelf: 'center', paddingHorizontal: 24, paddingVertical: 10, borderRadius: 20, borderWidth: 1 },
})
