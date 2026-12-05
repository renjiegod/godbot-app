import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  deviceIdFor, generateKeyPair, signRelayAccountLink, verifyRelayAccountLink,
  type RelayAccountLink,
} from '../../godbot/link/index.ts'
import { accountComputer, accountMachines, relayDeviceName, renameRelayDevice, signInToRelay, verifiedDevices, type RelayAccountSession } from './relay-account.ts'

const accountId = '5e16d87e-3c63-45fb-9630-c21573068b50'
const phoneId = '22364e87-1715-4b5b-aac4-712ca1fd37cc'
const hostId = '8e640c1b-638d-4f38-9c78-b5c96e7fe706'
const bearer = 'a'.repeat(43)

test('device rename validates the byte limit and sends the normalized name without changing the account identity', async t => {
  const session = { server: 'wss://relay.example.test/v1/link', token: bearer } as RelayAccountSession
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(url)
    assert.equal(init.method, 'PATCH')
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + bearer)
    assert.deepEqual(JSON.parse(String(init.body)), { name: '客厅 🎛' })
    return new Response(null, { status: 204 })
  })
  assert.equal(relayDeviceName('🙂'.repeat(32)), '🙂'.repeat(32))
  for (const invalid of ['  ', 'a\nb', '🙂'.repeat(33)]) {
    await assert.rejects(renameRelayDevice(session, hostId, invalid), /Enter a device name/)
  }
  assert.equal(await renameRelayDevice(session, hostId, ' 客厅 🎛　'), '客厅 🎛')
  assert.deepEqual(requests, ['https://relay.example.test/v1/account/devices/' + hostId])
})

test('device rename distinguishes an older relay from a removed device', async t => {
  const session = { server: 'wss://relay.example.test/v1/link', token: bearer } as RelayAccountSession
  let code = 'NOT_FOUND'
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code }, { status: 404 }))
  await assert.rejects(renameRelayDevice(session, hostId, 'Studio'), /does not support renaming devices/)
  code = 'DEVICE_NOT_FOUND'
  await assert.rejects(renameRelayDevice(session, hostId, 'Studio'), { status: 404, code })
})

test('Android enrollment signs distinct team and machine identities and sends no password or private key', async t => {
  const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
  const password = 'temporary-account-test-password'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) })
    return requests.length === 1 ?
      Response.json({ accountId, deviceId: phoneId, username: 'studio', token: bearer, accountKey: requests[0].body.accountKey }) :
      new Response(null, { status: 204 })
  })
  const session = await signInToRelay({ server: 'wss://relay.example.test/v1/link', username: ' Studio ', password, register: true }, 'Phone')
  assert.equal(requests[0].url, 'https://relay.example.test/v1/account/register')
  assert.deepEqual(Object.keys(requests[0].body).sort(), ['accountKey', 'loginProof', 'name', 'username'])
  assert.equal(requests[0].body.username, 'studio')
  assert.notEqual(session.teamIdentity.deviceId, session.machineIdentity.deviceId)
  assert.equal(requests[1].url, 'https://relay.example.test/v1/account/devices/links')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer ' + bearer)
  const links = requests[1].body.links as RelayAccountLink[]
  assert.deepEqual(links.map(link => link.kind), ['team-client', 'computer-client'])
  assert.ok(links.every(link => verifyRelayAccountLink(session.accountKey, accountId, phoneId, link)))
  const sent = JSON.stringify(requests.map(request => request.body))
  assert.ok(![password, session.teamIdentity.privateKey, session.machineIdentity.privateKey].some(secret => sent.includes(secret)))
})

test('only a signed roster entry can become an account workbench or remote host', async t => {
  const captured: { loginProof?: string; accountKey?: string } = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/register')) {
      Object.assign(captured, JSON.parse(String(init.body)))
      return Response.json({ accountId, deviceId: phoneId, username: 'studio', token: bearer, accountKey: captured.accountKey })
    }
    return new Response(null, { status: 204 })
  })
  const credentials = { server: 'wss://relay.example.test/v1/link', username: 'studio', password: 'ephemeral-test-password-02', register: true }
  const session = await signInToRelay(credentials, 'Phone')
  const { deriveRelayAccount } = await import('../../godbot/link/index.ts')
  const proof = await deriveRelayAccount(credentials.server, credentials.username, credentials.password)
  assert.equal(captured.accountKey, proof.accountKey)
  function signed(kind: 'team-host' | 'computer-host') {
    const { publicKey } = generateKeyPair()
    const link = { deviceId: deviceIdFor(publicKey), identityKey: publicKey, role: 'host' as const, kind, online: true }
    return { ...link, signature: signRelayAccountLink(proof.signingSeed, accountId, hostId, link) }
  }
  const team = signed('team-host'), machine = signed('computer-host')
  const directory = verifiedDevices(session, [{
    deviceId: hostId, name: 'Studio', lastSeen: 45,
    links: [{ ...team, signature: 'invalid' }, team, { ...machine, kind: 'team-host' }, machine],
  }, {
    deviceId: phoneId, name: 'Replayed device', lastSeen: 46, links: [team, machine],
  }])
  assert.deepEqual(directory.map(device => device.links.map(link => link.kind)), [['team-host', 'computer-host'], []])
  assert.equal(accountComputer(session, directory[0], 'team-host')?.hostDeviceId, team.deviceId)
  assert.deepEqual(accountMachines(session, directory).map(({ hostDeviceId, relayAccount }) => [hostDeviceId, relayAccount]), [
    [machine.deviceId, { sessionId: phoneId, kind: 'computer-host' }],
  ])
})

test('Android refuses a relay account response with the wrong signing identity before enrollment', async t => {
  const endpoints: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    endpoints.push(new URL(url).pathname)
    return Response.json({ accountId, deviceId: phoneId, username: 'studio', token: bearer, accountKey: 'a'.repeat(43) })
  })
  await assert.rejects(
    () => signInToRelay({ server: 'wss://relay.example.test/v1/link', username: 'studio', password: 'test-password-03', register: false }, 'Phone'),
    { message: 'The relay account identity could not be verified.' },
  )
  assert.deepEqual(endpoints, ['/v1/account/login'])
})
