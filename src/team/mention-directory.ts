import { commentAddress } from '../../godbot/shared/work-board-discussion-format.js'
import type { Bot, TeamState } from '../connection.ts'

interface Named { id: string; name: string }
export interface MentionBot extends Named {
  machine?: Named
  section?: Named
  target?: string
  label?: string
}
interface DirectoryBot extends Named { sectionId?: string; sectionName?: string; target: string }
interface DirectoryMachine extends Named { bots: DirectoryBot[]; error?: string }
export interface BotDirectory { machineName: string; machines: DirectoryMachine[] }

export function missingBotDirectory(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object' || !('code' in failure)) return false
  return failure.code === 'bot/not-found' || (failure.code === 'bot/unavailable' && 'message' in failure &&
    typeof failure.message === 'string' && failure.message.includes('bot-directory'))
}

export function readBotDirectory(value: unknown): BotDirectory {
  if (!value || typeof value !== 'object' || !('machines' in value) || !Array.isArray(value.machines)) throw Error('Invalid bot directory')
  const machines: DirectoryMachine[] = []
  for (const machine of value.machines) {
    if (typeof machine?.id !== 'string' || !machine.id || typeof machine.name !== 'string') continue
    const bots = (Array.isArray(machine.bots) ? machine.bots : []).filter((bot: DirectoryBot) => {
      if (typeof bot?.id !== 'string' || !bot.id || typeof bot.name !== 'string' || !bot.name || typeof bot.target !== 'string') return false
      if ((bot.sectionId != null && typeof bot.sectionId !== 'string') || (bot.sectionName != null && typeof bot.sectionName !== 'string')) return false
      const match = /^godbot:\/\/bot\/([^/\s()[\]<>?#\\]+)\/([^/\s()[\]<>?#\\]+)$/u.exec(bot.target)
      try { return !!match && decodeURIComponent(match[1]) === machine.id && decodeURIComponent(match[2]) === bot.id }
      catch { return false }
    })
    machines.push({ id: machine.id, name: machine.name, bots, ...(typeof machine.error === 'string' && machine.error ? { error: machine.error } : {}) })
  }
  return { machineName: 'machineName' in value && typeof value.machineName === 'string' ? value.machineName : '', machines }
}

export function mentionBots(local: Bot[], sections: TeamState['sections'], localName: string, ungrouped: string, directory?: BotDirectory): MentionBot[] {
  const sectionNames = new Map(sections?.map(section => [section.id, section.name]))
  const here = { id: '', name: directory?.machineName || localName }
  const options: MentionBot[] = local.map(bot => ({ ...bot, machine: here,
    section: { id: bot.sectionId ?? '', name: sectionNames.get(bot.sectionId ?? '') || ungrouped },
  }))
  const machines = directory?.machines ?? []
  for (const peer of machines) {
    if (peer.error) continue
    const name = peer.name || peer.id
    const namesakes = machines.filter(other => other.id !== peer.id && other.name === name)
    const suffix = peer.id.slice(-6)
    const qualifier = namesakes.some(other => other.id.endsWith(suffix)) ? peer.id : suffix
    const machine = { id: peer.id, name: namesakes.length || name === here.name ? `${name} · ${qualifier}` : name }
    for (const bot of peer.bots) {
      const section = { id: bot.sectionId || '', name: bot.sectionName || ungrouped }
      const duplicateName = peer.bots.some(other => other.id !== bot.id && other.name === bot.name)
      options.push({ id: bot.id, name: bot.name, machine, section, target: bot.target,
        label: [bot.name, ...(duplicateName ? [section.name] : []), machine.name].join(' · ') })
    }
  }
  return options
}

// Match the chat and board address boundary even when the only local bot is the
// current speaker and the remote roster hasn't arrived yet.
export function mentionQuery(text: string, cursor: number) {
  const match = /(?:^|[^\w./\\@])@([^@\n,，。;；!?！？()[\]<>]*?)$/u.exec(text.slice(0, cursor))
  return match && !/\s$/u.test(match[1]) ? { start: cursor - match[1].length - 1, end: cursor, query: match[1].toLowerCase() } : null
}

export function mentionAddress(text: string, cursor: number, bots: MentionBot[]) {
  if (!bots.some(bot => bot.machine)) return commentAddress(text, cursor, bots) as { start: number; end: number; options: MentionBot[] } | null
  const range = mentionQuery(text, cursor)
  if (!range) return null
  const options = bots.filter(bot => [bot.name, bot.machine?.name, bot.section?.name].some(field => field?.toLowerCase().includes(range.query)))
  return options.length ? { start: range.start, end: cursor, options } : null
}

export function mentionGroups(bots: MentionBot[]) {
  const groups = new Map<string, { key: string; heading?: string; bots: MentionBot[] }>()
  for (const bot of bots) {
    const key = JSON.stringify([bot.machine?.id, bot.section?.id])
    let group = groups.get(key)
    if (!group) {
      group = { key, heading: bot.machine ? [bot.machine.name, bot.section?.name].filter(Boolean).join(' › ') : undefined, bots: [] }
      groups.set(key, group)
    }
    group.bots.push(bot)
  }
  return [...groups.values()]
}

export interface SelectedMention { start: number; end: number; label: string; target: string }
export interface MentionDraft { text: string; selections: SelectedMention[] }

// Native TextInput edits visible characters and reports UTF-16 caret offsets.
// Preserve selected identities on either side of an edit. Editing the mention
// itself turns the edited characters into ordinary text.
export function editMentionDraft(before: MentionDraft, text: string, inserted?: SelectedMention): MentionDraft {
  let left = 0
  while (left < before.text.length && left < text.length && before.text[left] === text[left]) left++
  let oldRight = before.text.length, newRight = text.length
  while (oldRight > 0 && newRight > 0 && before.text[oldRight - 1] === text[newRight - 1]) { oldRight--; newRight-- }
  const delta = text.length - before.text.length
  const selections: SelectedMention[] = []
  for (const entry of before.selections) {
    const prefix = entry.end <= left
    const suffix = entry.start >= oldRight
    // Two identical visible strings can make an edit ambiguous. Never route
    // an edited mention to another identity based on its display name alone.
    if (delta && prefix && suffix) continue
    const retained = prefix ? entry : suffix ? { ...entry, start: entry.start + delta, end: entry.end + delta } : null
    if (retained && (!inserted || retained.end <= inserted.start || retained.start >= inserted.end)) selections.push(retained)
  }
  if (inserted) selections.push(inserted)
  const stable = selections.filter((entry, index) => {
    if (/[\p{L}\p{N}_./\\@]$/u.test(text.slice(0, entry.start)) || /^(?:[\p{L}\p{N}_/\\-]|\.[\p{L}\p{N}_-])/u.test(text.slice(entry.end))) return false
    return !selections.some((other, j) => j !== index && entry.start < other.end && other.start < entry.end)
  })
  return { text, selections: stable.sort((a, b) => a.start - b.start) }
}

export function mentionWireText(draft: MentionDraft) {
  let wire = '', cursor = 0
  for (const entry of draft.selections) {
    if (draft.text.slice(entry.start, entry.end) !== '@' + entry.label) continue
    const label = entry.label.replace(/[\\[\]]/g, '\\$&')
    wire += draft.text.slice(cursor, entry.start) + `@[${label}](${entry.target})`
    cursor = entry.end
  }
  return wire + draft.text.slice(cursor)
}
