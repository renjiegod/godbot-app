import type { TeamState } from '../connection.ts'

// The team lead's look, matched to Godbot's Web (team-ui/sources.js indexRoster and
// team-ui/mark.js BotMark).

// The GodBot character in cyan is the team's first Main Bot look; Web draws it as the
// Godbot badge (host/assets/godbot-icon-*.svg) instead of the generated character.
// An uploaded photo still wins.
export const isGodbotBadge = (look: { shape?: string; color?: string; image?: string }): boolean =>
  !look.image && look.shape === 'godbot' && look.color === 'cyan'

// The first Main Bot's previous default look was a blue whale. Resolve it for display,
// as Web does, keeping uploaded photos (also sent as a ref), custom looks and every
// other member's avatar.
export function withLeadLook(team: TeamState): TeamState {
  const leadId = team.mainBotId ?? team.mainBotIds?.[0]
  if (!Array.isArray(team.bots) || !leadId) return team
  let changed = false
  const bots = team.bots.map((bot) => {
    const avatar = bot.avatar
    if (bot.id !== leadId || avatar?.shape !== 'whale' || bot.color !== 'deepseek' || avatar.image || avatar.imageRef) return bot
    changed = true
    return { ...bot, color: 'cyan', avatar: { ...avatar, shape: 'godbot' } }
  })
  return changed ? { ...team, bots } : team
}
