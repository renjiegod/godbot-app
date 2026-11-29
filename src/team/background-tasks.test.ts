import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backgroundKindLabel, backgroundSummary } from '../../godbot/shared/background-tasks.js'
import type { TeamState } from '../connection.ts'
import { setLang, t } from '../ui/i18n.ts'
import { elapsedLabel } from './member-work.ts'
import { partTasks } from './background-tasks.ts'

const work: TeamState['work'] = { background: { p1: [
  { id: 'b2', kind: 'shell', title: 'Run the e2e suite', command: 'npm run test:e2e', since: 200, output: true, stop: true },
  { id: 'm1', kind: 'monitor', title: 'Watch the release train', command: 'gh run watch 42', since: 100, output: true, stop: true },
] } }

test('a part lists the tasks the host named, oldest first, and a host without the list leaves it empty', () => {
  assert.deepEqual(partTasks(work, 'p1').map(task => task.id), ['m1', 'b2'])
  assert.deepEqual(partTasks(work, 'p2'), [])
  assert.deepEqual(partTasks({ turns: {} }, 'p1'), [])
  assert.deepEqual(partTasks(undefined, 'p1'), [])
  assert.deepEqual(partTasks(work, undefined), [])
})

test('the status line and the sheet read the desktop words in Chinese', () => {
  setLang('zh')
  try {
    const [monitor] = partTasks(work, 'p1')
    assert.equal(backgroundSummary([monitor], t), '监视器 · Watch the release train')
    assert.equal(backgroundSummary(partTasks(work, 'p1'), t), '2 个后台任务')
    assert.equal(backgroundKindLabel('shell', t), 'Shell 命令')
    assert.equal(backgroundKindLabel('agent', t), '子 Agent')
    assert.equal(t('Working in the background'), '后台任务运行中')
    assert.equal(t('View background tasks'), '查看后台任务')
    assert.equal(t('Background tasks'), '后台任务')
    assert.equal(t('Running for {time}', { time: elapsedLabel(65_000) }), '已运行 1m 5s')
    assert.equal(t('Recent output'), '最近输出')
    assert.equal(t('Stop task'), '停止任务')
    assert.equal(t('All background tasks have ended'), '后台任务都已结束')
  } finally {
    setLang('system')
  }
  setLang('en')
  try {
    assert.equal(backgroundSummary(partTasks(work, 'p1'), t), '2 background tasks')
  } finally {
    setLang('system')
  }
})
