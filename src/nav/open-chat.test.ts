import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CommonActions, StackRouter, type NavigationAction } from '@react-navigation/routers'
import { activeChatTarget, openChat } from './open-chat.ts'
import type { ChatTarget } from './sidebar-roster.ts'

const ROUTE_NAMES = ['Chat', 'BotDetails', 'SharedCapabilities', 'GroupDetails', 'GroupSettings', 'Memory', 'Settings', 'Needs', 'NewBot', 'NewGroup']
const SETTINGS_NAMES = ['SettingsHome', 'Computers', 'LocalAgents', 'GodbotAgent']
const OPTIONS = {
  routeNames: ROUTE_NAMES,
  routeParamList: {},
  routeGetIdList: {},
}
const SETTINGS_OPTIONS = {
  routeNames: SETTINGS_NAMES,
  routeParamList: {},
  routeGetIdList: {},
}

// Simulates NavigationContainerRef outside Stack.Navigator: exposes dispatch and
// CommonActions, never StackActions methods like popTo, and bubbles unhandled
// child-stack actions up to the root stack router.
function createContainer(initialParams?: ChatTarget) {
  const rootRouter = StackRouter({})
  const settingsRouter = StackRouter({})
  const options = { ...OPTIONS, routeParamList: { Chat: initialParams } }
  let state = rootRouter.getInitialState(options)
  return {
    getState: () => state,
    dispatch(action: NavigationAction) {
      const top = state.routes[state.index]
      if (top.name === 'Settings' && top.state !== undefined) {
        const nextChild = settingsRouter.getStateForAction(top.state as any, action as any, SETTINGS_OPTIONS)
        if (nextChild !== null) {
          const fullChild = settingsRouter.getRehydratedState(nextChild, SETTINGS_OPTIONS)
          state = {
            ...state,
            routes: state.routes.map((route, i) => (i === state.index ? { ...route, state: fullChild } : route)),
          }
          return
        }
      }
      const next = rootRouter.getStateForAction(state, action as any, options)
      if (next !== null) state = rootRouter.getRehydratedState(next, options)
    },
    openSettingsSubpage(name: string) {
      const next = rootRouter.getRehydratedState(
        rootRouter.getStateForAction(state, CommonActions.navigate('Settings'), options)!,
        options,
      )
      const childInit = settingsRouter.getInitialState(SETTINGS_OPTIONS)
      const childNext = settingsRouter.getRehydratedState(
        settingsRouter.getStateForAction(childInit, CommonActions.navigate(name), SETTINGS_OPTIONS)!,
        SETTINGS_OPTIONS,
      )
      state = {
        ...next,
        routes: next.routes.map(route => (route.name === 'Settings' ? { ...route, state: childNext } : route)),
      }
    },
  }
}

test('openChat switches Bots in place from a container-level caller without popTo method', () => {
  const container = createContainer({ kind: 'bot', id: 'b-chief' })
  assert.equal('popTo' in container, false)
  openChat(container, { kind: 'bot', id: 'b-coder' })
  assert.equal(container.getState().routes.length, 1)
  assert.equal(container.getState().routes[0].name, 'Chat')
  assert.deepEqual(activeChatTarget(container.getState()), { kind: 'bot', id: 'b-coder' })
})

test('openChat pops pushed details screens and nested Settings sheets back to the target chat', () => {
  const container = createContainer({ kind: 'bot', id: 'b-chief' })
  container.dispatch(CommonActions.navigate('BotDetails', { botId: 'b-chief' }))
  container.dispatch(CommonActions.navigate('Memory', { id: 'b-chief', name: 'Chief', group: false }))
  assert.equal(container.getState().routes.length, 3)

  openChat(container, { kind: 'room', id: 'r-team' })
  assert.equal(container.getState().routes.length, 1)
  assert.deepEqual(activeChatTarget(container.getState()), { kind: 'room', id: 'r-team' })

  container.openSettingsSubpage('GodbotAgent')
  assert.equal(container.getState().routes.at(-1)?.name, 'Settings')
  openChat(container, { kind: 'bot', id: 'b-writer' })
  assert.equal(container.getState().routes.length, 1)
  assert.deepEqual(activeChatTarget(container.getState()), { kind: 'bot', id: 'b-writer' })
})

test('openChat with no target pops back to Chat while preserving existing params', () => {
  const container = createContainer({ kind: 'bot', id: 'b-coder' })
  container.dispatch(CommonActions.navigate('BotDetails', { botId: 'b-coder' }))
  container.dispatch(CommonActions.navigate('SharedCapabilities'))
  openChat(container)
  assert.equal(container.getState().routes.length, 1)
  assert.deepEqual(container.getState().routes[0].params, { kind: 'bot', id: 'b-coder' })
})

test('activeChatTarget resolves launch fallback and clears when another screen is on top', () => {
  const fresh = createContainer()
  assert.deepEqual(activeChatTarget(fresh.getState(), 'b-chief'), { kind: 'bot', id: 'b-chief' })
  assert.equal(activeChatTarget(fresh.getState(), undefined), undefined)

  openChat(fresh, { kind: 'room', id: 'r-1' })
  assert.deepEqual(activeChatTarget(fresh.getState(), 'b-chief'), { kind: 'room', id: 'r-1' })

  fresh.dispatch(CommonActions.navigate('Needs'))
  assert.equal(activeChatTarget(fresh.getState(), 'b-chief'), undefined)
})

test('openChat clears a restored read-only session when selecting the conversation normally', () => {
  const target = { kind: 'bot', id: 'b-coder', readOnlyPart: 's-running' } as const
  const container = createContainer(target)
  assert.deepEqual(container.getState().routes[0].params, target)
  openChat(container, { kind: 'bot', id: target.id })
  assert.deepEqual(container.getState().routes[0].params, { kind: 'bot', id: target.id, readOnlyPart: undefined })
  openChat(container, target)
  assert.deepEqual(container.getState().routes[0].params, target)
})
