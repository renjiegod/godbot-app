import assert from 'node:assert/strict'
import test from 'node:test'
import { hostText, setLang, t } from '../ui/i18n.ts'

test('an error the app cannot translate is shown exactly as the computer sent it', () => {
  setLang('zh')
  // Godbot writes some errors in Chinese; t() would put spaces between Han and Latin letters.
  const chinese = '只有 owner 才能把 Bot 绑定到沙箱账号'
  const unspaced = '只有owner才能把Bot绑定到沙箱账号'
  assert.equal(hostText(unspaced), unspaced)
  assert.equal(hostText(chinese), chinese)
  assert.notEqual(t(unspaced), unspaced)
  // An English message with no translation stays English; one Godbot's dictionary knows is translated.
  assert.equal(hostText('Sandbox e2e-box is not running (exit 137)'), 'Sandbox e2e-box is not running (exit 137)')
  assert.notEqual(hostText('This DeepSeek Harness cannot list folders'), 'This DeepSeek Harness cannot list folders')
  // One the app knows is translated.
  assert.equal(hostText('Update Godbot on the computer to use this phone.'), '请先更新电脑上的 Godbot，再用这台手机。')
  setLang('en')
  assert.equal(hostText(unspaced), unspaced)
  assert.equal(hostText('Update Godbot on the computer to use this phone.'), 'Update Godbot on the computer to use this phone.')
})

test('work board messages from the computer read in Chinese on the phone', async () => {
  const { eventPhrase } = await import('../../godbot/shared/work-board.js')
  setLang('zh')
  // A reason the board shows on a card, a message that carries a number, and a Bot's own words.
  assert.equal(hostText('Waiting for the successor turn.'), '等待接续的回合。')
  assert.equal(hostText('Deliveries waiting for review: 3'), '3 项交付等待验收')
  assert.equal(hostText('Automatic failover from Codex.'), '已从 Codex 自动切换。')
  assert.equal(hostText('Deployed to staging.'), 'Deployed to staging.')
  // History events read as phrases, including a blocked move named by its failure code.
  assert.equal(t(eventPhrase({ kind: 'dependency', state: 'waiting' })), '更新了子任务状态')
  assert.equal(t(eventPhrase({ kind: 'stopped', from: 'running', state: 'blocked' })), t('marked the work blocked'))
  setLang('en')
  assert.equal(hostText('Waiting for the successor turn.'), 'Waiting for the successor turn.')
})

test('activity comments the computer files read in Chinese, and posted comments read as written', async () => {
  const { commentText } = await import('../../godbot/shared/work-board-discussion-format.js')
  const restart = 'The host restarted. Waiting for an attributable continuation or delivery receipt.'
  setLang('zh')
  // A blocker reason the computer writes into a Bot's activity comment.
  assert.equal(commentText({ activity: 'blocked', body: restart }, hostText), '宿主已重启，正在等待能归到这项工作的续跑或投递回执。')
  // A Bot's own progress and a comment someone posted are shown as written.
  assert.equal(commentText({ activity: 'progress', body: 'Deployed to staging.' }, hostText), 'Deployed to staging.')
  assert.equal(commentText({ body: restart }, hostText), restart)
  setLang('en')
  assert.equal(commentText({ activity: 'blocked', body: restart }, hostText), restart)
  // The work item page shows each comment through commentText(), never the raw body.
  const { readFileSync } = await import('node:fs')
  const screen = readFileSync(new URL('../screens/work-board-discussion.tsx', import.meta.url), 'utf8')
  assert.match(screen, /<CommentBody body=\{commentText\(entry, hostText\)\} \/>/)
  assert.doesNotMatch(screen, /<CommentBody body=\{entry\.body\}/)
})
