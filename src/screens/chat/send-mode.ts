export type ChatSendMode = { mode: 'queue' } | { mode: 'steer'; expectedTurn: number }

export interface ChatSendTarget {
  running: boolean
  canSendSteer?: boolean
  turn?: number
}

export function composerSendMode(target: ChatSendTarget | undefined, text: string, hasAttachments: boolean): ChatSendMode | undefined {
  if (!target?.running) return undefined
  const { turn } = target
  // A slash command needs a turn of its own. An absolute path with further slashes is ordinary text.
  const command = /^\/([\p{L}\p{N}_:-]+)(?:\s|$)/u.exec(text.trimStart())?.[1]
  if (command?.toLowerCase() === 'goal') return undefined
  if (command || hasAttachments || !target.canSendSteer || turn === undefined || !Number.isSafeInteger(turn) || turn < 1) return { mode: 'queue' }
  return { mode: 'steer', expectedTurn: turn }
}
