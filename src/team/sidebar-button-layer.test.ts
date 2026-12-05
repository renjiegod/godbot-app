import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('Android tokens and button layer primitives define unified squircle tokens', () => {
  const tokens = read('../ui/tokens.ts')
  assert.match(tokens, /export const rgba\s*=/)
  for (const key of ['btnTonal', 'btnTonalActive', 'btnBorder', 'dockBg', 'dangerSoft']) {
    assert.match(tokens, new RegExp(`\\b${key}\\b`), `tokens.ts missing ${key}`)
  }
  assert.match(tokens, /buttonSm:\s*10/)
  assert.match(tokens, /button:\s*12/)

  const buttons = read('../ui/buttons.tsx')
  assert.match(buttons, /export function IconButton\(/)
  assert.match(buttons, /export function ActionButton\(/)
  assert.match(buttons, /sm:\s*\{\s*box:\s*36,\s*r:\s*radius\.buttonSm\s*\}/)
  assert.match(buttons, /md:\s*\{\s*box:\s*40,\s*r:\s*radius\.buttonSm\s*\}/)
  assert.match(buttons, /lg:\s*\{\s*box:\s*44,\s*r:\s*radius\.button\s*\}/)

  const icons = read('../ui/icons.tsx')
  assert.match(icons, /export function BoardIcon\(/)
  assert.match(icons, /export function MonitorIcon\(/)
})

test('ShellB drawer uses calm top header, bottom utility dock, and clean host + Settings footer', () => {
  const shell = read('../nav/ShellB.tsx')

  assert.doesNotMatch(shell, /▤/)
  assert.doesNotMatch(shell, /styles\.remoteComputers/)

  // Top header uniform md squircles
  assert.match(shell, /<IconButton label=\{t\('New section'\)\} size="md" variant="tonal"/)
  assert.match(shell, /<IconButton label=\{t\('Search'\)\} size="md" variant="tonal" selected=\{searching\}/)
  assert.match(shell, /<IconButton label=\{t\('New'\)\} size="md" variant="tonal"/)

  // Utility dock placed between TeamList and foot
  const teamListIdx = shell.indexOf('<TeamList ')
  const dockIdx = shell.indexOf('styles.dockWrap')
  const footIdx = shell.indexOf('styles.foot')
  assert.ok(teamListIdx !== -1 && dockIdx !== -1 && footIdx !== -1, 'ShellB drawer landmarks missing')
  assert.ok(teamListIdx < dockIdx && dockIdx < footIdx, 'dockWrap must appear after TeamList and before foot')

  // Dock tools keep expected accessibility labels and SVG icons
  assert.match(shell, /accessibilityLabel=\{t\('Work board'\)\}[\s\S]*?<BoardIcon /)
  assert.match(shell, /accessibilityLabel=\{t\('Automation'\)\}[\s\S]*?<ClockIcon /)
  assert.match(shell, /accessibilityLabel=\{t\('Remote Access'\)\}[\s\S]*?<MonitorIcon /)

  // Clean footer keeps host card and Settings IconButton
  assert.match(shell, /styles\.hostCard/)
  assert.match(shell, /<IconButton label=\{t\('Settings'\)\} size="lg" variant="tonal"/)

  // Chat header uses ghost lg squircle buttons
  assert.match(shell, /<IconButton label=\{t\('Open team list'\)\} size="lg" variant="ghost"/)
  assert.match(shell, /<IconButton label=\{t\('Side chat'\)\} size="lg" variant="ghost"/)
})

test('TeamList horizontal Main Bot card and manage.tsx RoundButton align with squircle button layer', () => {
  const teamList = read('../screens/TeamList.tsx')
  assert.match(teamList, /leadSelected/)
  assert.match(teamList, /styles\.tileBody/)
  assert.match(teamList, /tile:\s*\{\s*flexDirection:\s*'row',\s*alignItems:\s*'center'/)
  assert.match(teamList, /<IconButton label=\{t\('\{name\} actions', \{ name: section\.name \}\)\} size="sm" variant="ghost"/)

  const manage = read('../screens/manage.tsx')
  assert.match(manage, /function RoundButton[\s\S]*?<IconButton label=\{label\} size="md" variant="tonal"/)
})
