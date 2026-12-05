import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ed25519 } from '@noble/curves/ed25519'
import { deviceIdFor, generateKeyPair, signRelayAccountLink, toBase64Url } from '../../godbot/link/index.ts'
import {
  accountComputer, cancelRelayGitHub, completeRelayGitHub, githubLoginError,
  listRelayDevices, relaySupportsGitHub, startRelayGitHub,
} from './relay-account.ts'

const server = 'wss://relay.example.test/v1/link'
const accountId = '5e16d87e-3c63-45fb-9630-c21573068b50'
const phoneId = '22364e87-1715-4b5b-aac4-712ca1fd37cc'
const workbenchId = '8e640c1b-638d-4f38-9c78-b5c96e7fe706'
const flowToken = 'a'.repeat(43)
const token = 'b'.repeat(43)
const signingSeed = new Uint8Array(32).fill(7)
const accountKey = toBase64Url(ed25519.getPublicKey(signingSeed))
const start = {
  flowToken,
  authorizationURL: 'https://github.com/login/oauth/authorize?client_id=example&state=fixture&code_challenge=fixture&code_challenge_method=S256',
  expiresInMs: 600_000,
  pollAfterMs: 1_000,
}
const session = { accountId, deviceId: phoneId, username: 'github-user_octo', token, accountKey, provider: 'github' }

test('GitHub authorization uses predeclared device identities and resolves the signed roster after completion', async t => {
  const requests: { path: string; headers: Headers; body?: unknown }[] = []
  const { publicKey } = generateKeyPair()
  const link = { deviceId: deviceIdFor(publicKey), identityKey: publicKey, kind: 'team-host', role: 'host', online: true } as const
  const signature = signRelayAccountLink(toBase64Url(signingSeed), accountId, workbenchId, link)
  let checks = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const address = new URL(url)
    assert.equal(address.search, '')
    requests.push({ path: address.pathname, headers: new Headers(init.headers), body: init.body && JSON.parse(String(init.body)) })
    switch (address.pathname) {
      case '/v1/account/providers': return Response.json({ github: true })
      case '/v1/account/github/start': return Response.json(start)
      case '/v1/account/github/complete': return Response.json(++checks === 1 ? { status: 'pending' } : { status: 'complete', session })
      case '/v1/account/devices': return Response.json({ devices: [{ deviceId: workbenchId, name: 'Workbench', lastSeen: 1, links: [{ ...link, signature }] }] })
      default: throw new Error('unexpected fixture request')
    }
  })
  assert.ok(await relaySupportsGitHub(server))
  const flow = await startRelayGitHub(server, 'Phone')
  assert.equal(flow.authorizationURL, start.authorizationURL)
  assert.equal(await completeRelayGitHub(flow), null)
  const signedIn = await completeRelayGitHub(flow)
  assert.ok(signedIn)
  assert.equal(signedIn.provider, 'github')
  assert.deepEqual(signedIn.teamIdentity, flow.teamIdentity)
  assert.deepEqual(signedIn.machineIdentity, flow.machineIdentity)
  assert.deepEqual(requests[1].body, {
    name: 'Phone',
    links: [
      { deviceId: flow.teamIdentity.deviceId, identityKey: flow.teamIdentity.publicKey, accessToken: flow.teamIdentity.accessToken, kind: 'team-client', role: 'client' },
      { deviceId: flow.machineIdentity.deviceId, identityKey: flow.machineIdentity.publicKey, accessToken: flow.machineIdentity.accessToken, kind: 'computer-client', role: 'client' },
    ],
  })
  assert.deepEqual(requests.slice(2).map(request => request.body), [{ flowToken }, { flowToken }])
  const devices = await listRelayDevices(signedIn)
  assert.equal(requests.at(-1)?.headers.get('authorization'), 'Bearer ' + token)
  assert.equal(accountComputer(signedIn, devices[0], 'team-host')?.hostKey, publicKey)
  assert.ok(requests.every(request => request.path !== '/v1/account/devices/links'))
  assert.ok(!JSON.stringify(requests.map(request => request.body)).includes(flow.teamIdentity.privateKey))
  assert.ok(!JSON.stringify(requests.map(request => request.body)).includes(flow.machineIdentity.privateKey))
})

test('GitHub sign-in rejects an unsafe browser URL and releases its relay flow', async t => {
  const requests: { path: string; method?: string; authorization: string | null }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    requests.push({ path, method: init.method, authorization: new Headers(init.headers).get('authorization') })
    if (path.endsWith('/flow')) return new Response(null, { status: 204 })
    return Response.json({ ...start, authorizationURL: 'https://github.com.example.test/login/oauth/authorize' })
  })
  await assert.rejects(() => startRelayGitHub(server, 'Phone'), { message: 'The relay returned an invalid GitHub authorization address.' })
  assert.deepEqual(requests, [
    { path: '/v1/account/github/start', method: 'POST', authorization: null },
    { path: '/v1/account/github/flow', method: 'DELETE', authorization: 'Bearer ' + flowToken },
  ])
})

test('GitHub sign-in surfaces relay denial and refuses an invalid completed session', async t => {
  let failure = true
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/providers')) return Response.json({ github: false })
    if (url.endsWith('/start')) return Response.json(start)
    if (url.endsWith('/flow')) {
      assert.equal(init.method, 'DELETE')
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + flowToken)
      return new Response(null, { status: 204 })
    }
    if (failure) return Response.json({ code: 'GITHUB_DENIED' }, { status: 403 })
    return Response.json({ status: 'complete', session: { ...session, accountKey: 'invalid' } })
  })
  assert.equal(await relaySupportsGitHub(server), false)
  const flow = await startRelayGitHub(server, 'Phone')
  await assert.rejects(() => completeRelayGitHub(flow), (error: unknown) => {
    assert.equal(githubLoginError(error), 'GitHub authorization was denied. Try signing in again.')
    return true
  })
  failure = false
  await assert.rejects(() => completeRelayGitHub(flow), { message: 'The relay returned an invalid account session.' })
  await cancelRelayGitHub(flow)
})
