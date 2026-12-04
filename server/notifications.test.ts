import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Notification } from '../shared/types.ts'
import { htmlUrl, subjectNumber, toNotification, type RawThread } from './notifications.ts'

const raw = (over: Partial<RawThread> = {}, subject: Partial<RawThread['subject']> = {}): RawThread => ({
  id: '1',
  reason: 'mention',
  unread: true,
  updated_at: '2026-12-04T10:00:00Z',
  last_read_at: null,
  subject: { title: 'Fix it', url: 'https://api.github.com/repos/o/r/pulls/12', type: 'PullRequest', ...subject },
  repository: { full_name: 'o/r', html_url: 'https://github.com/o/r' },
  ...over,
})

test('subject API urls map to numbers and html urls', () => {
  assert.equal(subjectNumber('https://api.github.com/repos/o/r/issues/7'), 7)
  assert.equal(subjectNumber(null), null)
  assert.equal(htmlUrl(raw()), 'https://github.com/o/r/pull/12')
  assert.equal(htmlUrl(raw({}, { type: 'Issue', url: 'https://api.github.com/repos/o/r/issues/7' })), 'https://github.com/o/r/issues/7')
  assert.equal(htmlUrl(raw({}, { type: 'Release', url: 'https://api.github.com/repos/o/r/releases/123' })), 'https://github.com/o/r/releases')
  assert.equal(htmlUrl(raw({}, { type: 'CheckSuite', url: null })), 'https://github.com/o/r')
})

test('done sticks until newer activity, item and brief are kept', () => {
  const prev = { doneAt: '2026-12-04T11:00:00Z', item: { id: 'PR_1' }, itemFetchedAt: '2026-12-04T11:00:00Z', brief: { summary: 's' } } as unknown as Notification
  const same = toNotification(raw(), prev)
  assert.equal(same.doneAt, prev.doneAt)
  assert.equal(same.item, prev.item)
  assert.equal(same.brief, prev.brief)
  assert.equal(same.number, 12)
  assert.equal(toNotification(raw({ updated_at: '2026-12-04T12:00:00Z' }), prev).doneAt, null)
  assert.equal(toNotification(raw(), null).doneAt, null)
})
