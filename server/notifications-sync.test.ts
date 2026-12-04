import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'inbox-test-'))
process.env.DATA_DIR = dir
process.env.PRESETS_FILE = join(dir, 'presets.json')
process.env.GITHUB_TOKEN = 'test'

const { applyAction, inboxNotifications, runNotificationSync } = await import('./notifications.ts')
const { getNotification, putNotifications } = await import('./db.ts')

type Call = { method: string; url: string; headers: Record<string, string> }
const calls: Call[] = []
let routes: (call: Call) => Response

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const call = { method: init.method ?? 'GET', url: String(input), headers: (init.headers ?? {}) as Record<string, string> }
  calls.push(call)
  return routes(call)
}) as typeof fetch

const thread = (id: string, updated: string, unread = true, type = 'Release') => ({
  id,
  reason: 'mention',
  unread,
  updated_at: updated,
  last_read_at: null,
  subject: { title: `t${id}`, url: null, type },
  repository: { full_name: 'o/r', html_url: 'https://github.com/o/r' },
})
const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { headers: { etag: '"e1"', ...headers } })

test('sync stores unread threads, uses the ETag and marks threads read elsewhere', async () => {
  routes = () => json([thread('1', '2026-12-01T00:00:00Z'), thread('2', '2026-12-01T00:00:00Z')])
  await runNotificationSync()
  assert.deepEqual(inboxNotifications().map((n) => n.id).sort(), ['1', '2'])

  // Within the full refresh window an unchanged first page is a 304, so nothing is touched.
  calls.length = 0
  routes = (c) => (c.url.includes('all=true') ? json([]) : new Response(null, { status: 304 }))
  await runNotificationSync()
  assert.equal(calls[0].headers['if-none-match'], '"e1"')
  assert.ok(getNotification('2')!.unread)

  // A full listing without thread 2 means it was read on github.com.
  putNotifications([{ ...getNotification('1')!, doneAt: null }])
  const { setMeta } = await import('./db.ts')
  setMeta('notifications:fullAt', '2000-01-01T00:00:00Z')
  routes = (c) => json(c.url.includes('all=true') ? [] : [thread('1', '2026-12-01T00:00:00Z')])
  await runNotificationSync()
  assert.equal(getNotification('2')!.unread, false)
  assert.equal(getNotification('1')!.unread, true)
})

test('a truncated unread listing does not mark the rest read', async () => {
  const { setMeta } = await import('./db.ts')
  setMeta('notifications:fullAt', '2000-01-01T00:00:00Z')
  putNotifications([{ ...getNotification('2')!, unread: true }])
  // Every page links to a next one, so the listing stops at the page limit.
  routes = (c) => (c.url.includes('all=true') ? json([]) : json([thread('1', '2026-12-01T00:00:00Z')], { link: '<https://api.github.com/notifications?page=9>; rel="next"' }))
  await runNotificationSync()
  assert.equal(getNotification('2')!.unread, true)
})

test('done deletes the thread, mute unsubscribes first, read patches, and done comes back on new activity', async () => {
  calls.length = 0
  routes = () => new Response(null, { status: 204 })
  await applyAction('1', 'mute')
  await applyAction('2', 'read')
  assert.deepEqual(
    calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
    ['PUT /notifications/threads/1/subscription', 'DELETE /notifications/threads/1', 'PATCH /notifications/threads/2'],
  )
  assert.ok(getNotification('1')!.doneAt)
  assert.equal(getNotification('2')!.doneAt, null)
  assert.deepEqual(inboxNotifications().map((n) => n.id), ['2'])

  routes = (c) => json(c.url.includes('all=true') ? [thread('1', '2099-01-01T00:00:00Z', false)] : [])
  await runNotificationSync()
  assert.equal(getNotification('1')!.doneAt, null)
})

test('react actions only take known reactions and comment ids', async () => {
  const { parseAction } = await import('./items.ts')
  assert.deepEqual(parseAction({ type: 'react', subjectId: 'IC_kwDO1', content: 'HEART' }), { type: 'react', subjectId: 'IC_kwDO1', content: 'HEART' })
  assert.throws(() => parseAction({ type: 'react', subjectId: 'IC_kwDO1', content: 'LAUGH' }), /content must be one of/)
  assert.throws(() => parseAction({ type: 'react', subjectId: '../x', content: 'HEART' }), /subjectId/)
})

test('item routes accept legacy node ids with an encoded "="', async () => {
  const { matchItemRoute } = await import('./items.ts')
  assert.equal(matchItemRoute('/api/items/MDU6SXNzdWUyMTcyNzg3OTE%3D')?.[1], 'MDU6SXNzdWUyMTcyNzg3OTE=')
  assert.equal(matchItemRoute('/api/items/PR_kw%3d/actions')?.[2], '/actions')
  assert.equal(matchItemRoute('/api/items/a%2Fb'), null)
})

test('review actions take line comments and a plain comment event', async () => {
  const { parseAction, matchItemRoute } = await import('./items.ts')
  const oid = 'a'.repeat(40)
  const line = { path: 'src/a.ts', line: 12, side: 'RIGHT', body: 'Why?' }
  assert.deepEqual(parseAction({ type: 'review', event: 'COMMENT', expectedHeadOid: oid, comments: [line] }), {
    type: 'review',
    event: 'COMMENT',
    expectedHeadOid: oid,
    comment: undefined,
    comments: [line],
  })
  assert.throws(() => parseAction({ type: 'review', event: 'COMMENT', expectedHeadOid: oid }), /needs a comment or line comments/)
  assert.deepEqual(parseAction({ type: 'auto-merge', method: 'SQUASH', expectedHeadOid: oid }), { type: 'auto-merge', method: 'SQUASH', expectedHeadOid: oid })
  assert.deepEqual(parseAction({ type: 'auto-merge', method: null, expectedHeadOid: oid }), { type: 'auto-merge', method: null, expectedHeadOid: oid })
  assert.throws(() => parseAction({ type: 'auto-merge', method: 'FAST', expectedHeadOid: oid }), /method must be null or one of/)
  assert.throws(() => parseAction({ type: 'review', event: 'APPROVE', expectedHeadOid: oid, comments: [{ ...line, side: 'UP' }] }), /side/)
  assert.throws(() => parseAction({ type: 'review', event: 'APPROVE', expectedHeadOid: oid, comments: [{ ...line, line: 0 }] }), /line number/)
  assert.throws(() => parseAction({ type: 'review', event: 'APPROVE', expectedHeadOid: oid, comments: [{ ...line, body: ' ' }] }), /body/)
  assert.equal(matchItemRoute('/api/items/PR_kw/files')?.[2], '/files')
})
