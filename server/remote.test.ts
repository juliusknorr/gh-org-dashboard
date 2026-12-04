import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KEY_COOKIE, remoteGate } from './remote.ts'

const KEY = 'secret-key'
const cookie = `other=1; ${KEY_COOKIE}=${KEY}`
const json = { 'content-type': 'application/json' }

test('remote requests without the key get the login page or a 401', () => {
  assert.deepEqual(remoteGate({ method: 'GET', url: '/', headers: {} }, KEY), { status: 'login' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/api/items', headers: {} }, KEY), { status: 'unauthorized' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/api/items', headers: { cookie: `${KEY_COOKIE}=wrong-key!` } }, KEY), { status: 'unauthorized' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/?key=nope', headers: {} }, KEY), { status: 'login', error: 'Wrong key' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/api/items?key=secret-key', headers: {} }, KEY), { status: 'unauthorized' })
})

test('the key link only redirects within the dashboard', () => {
  for (const [url, location] of [['/.//evil.com/?key=secret-key', '/evil.com/'], ['/x/..//evil.com?key=secret-key', '/evil.com']]) {
    const gate = remoteGate({ method: 'GET', url, headers: {} }, KEY)
    assert.equal(gate.status === 'redirect' && gate.location, location, url)
  }
})

test('the manifest and icon load without the key', () => {
  assert.deepEqual(remoteGate({ method: 'GET', url: '/manifest.json', headers: {} }, KEY), { status: 'ok' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/icon.png', headers: {} }, KEY), { status: 'ok' })
  assert.deepEqual(remoteGate({ method: 'GET', url: '/index.html', headers: {} }, KEY), { status: 'login' })
})

test('the key link sets the cookie and drops the key from the url', () => {
  const gate = remoteGate({ method: 'GET', url: '/team?key=secret-key', headers: {} }, KEY)
  assert.equal(gate.status, 'redirect')
  assert.ok(gate.status === 'redirect' && gate.location === '/team' && gate.cookie.startsWith(`${KEY_COOKIE}=${KEY};`) && gate.cookie.includes('HttpOnly'))
})

test('with the cookie, reads and JSON posts pass but Mac-only actions do not', () => {
  assert.deepEqual(remoteGate({ method: 'GET', url: '/api/items', headers: { cookie } }, KEY), { status: 'ok' })
  assert.deepEqual(remoteGate({ method: 'POST', url: '/api/items/x/actions', headers: { cookie, ...json } }, KEY), { status: 'ok' })
  assert.deepEqual(remoteGate({ method: 'POST', url: '/api/items/x/actions', headers: { cookie, 'content-type': 'text/plain' } }, KEY), { status: 'forbidden' })
  assert.deepEqual(remoteGate({ method: 'POST', url: '/api/items/x/review', headers: { cookie, ...json } }, KEY), { status: 'ok' })
  for (const route of ['POST /api/settings', 'POST /api/presets', 'POST /api/launch', 'POST /api/folders/open', 'GET /api/remote', 'POST /api/remote', 'POST /api/new-route', 'PUT /api/read', 'DELETE /api/views']) {
    const [method, url] = route.split(' ')
    assert.deepEqual(remoteGate({ method, url, headers: { cookie, ...json } }, KEY), { status: 'forbidden' }, route)
  }
})
