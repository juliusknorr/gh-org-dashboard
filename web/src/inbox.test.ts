import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Item, Notification } from '../../shared/types.ts'
import { countRepos, matchesQuery, nextAfter, parseQuery, setTerm } from './inbox.ts'

const n = (over: Partial<Notification> & { item?: Partial<Item> | null } = {}): Notification => ({
  id: String(Math.random()),
  reason: 'mention',
  unread: true,
  updatedAt: '2026-12-01T00:00:00Z',
  lastReadAt: null,
  doneAt: null,
  repo: 'Euro-Office/web-apps',
  subjectType: 'PullRequest',
  title: 'fix(deps): update mobile editors',
  url: '',
  number: 494,
  itemFetchedAt: null,
  brief: null,
  ...over,
  item: over.item === null ? null : ({ type: 'pr', state: 'open', author: 'renovate', bot: true, draft: false, labels: [{ name: 'dependencies', color: '' }], ...over.item } as Item),
})

test('parseQuery splits terms, negations, quoted values and free text', () => {
  assert.deepEqual(parseQuery('reason:mention -is:bot label:"needs info" mobile'), {
    terms: [
      { key: 'reason', value: 'mention', negate: false },
      { key: 'is', value: 'bot', negate: true },
      { key: 'label', value: 'needs info', negate: false },
    ],
    text: ['mobile'],
  })
})

test('matchesQuery filters by reason, repo globs, org, author, state and text', () => {
  const pr = n()
  assert.ok(matchesQuery(pr, ''))
  assert.ok(matchesQuery(pr, 'reason:participating'))
  assert.ok(!matchesQuery(n({ reason: 'subscribed' }), 'reason:participating'))
  assert.ok(matchesQuery(pr, 'repo:euro-office/*'))
  assert.ok(!matchesQuery(pr, 'repo:euro-office/sdkjs'))
  assert.ok(matchesQuery(pr, 'org:Euro-Office author:app/renovate is:open is:bot label:dependencies'))
  assert.ok(matchesQuery(pr, 'author:renovate[bot]'))
  assert.ok(!matchesQuery(pr, '-is:bot'))
  assert.ok(matchesQuery(pr, 'web-apps#494 mobile'))
  assert.ok(!matchesQuery(pr, 'desktop'))
  assert.ok(matchesQuery(n({ subjectType: 'Release', item: null }), 'type:release'))
})

test('action and is:summarized only count briefs for the current version', () => {
  const brief = { updatedAt: '2026-12-01T00:00:00Z', action: 'ack' } as Notification['brief']
  assert.ok(matchesQuery(n({ brief }), 'action:ack is:summarized'))
  assert.ok(!matchesQuery(n({ brief, updatedAt: '2026-12-02T00:00:00Z' }), 'action:ack'))
})

test('setTerm replaces a key instead of stacking it', () => {
  assert.equal(setTerm('reason:mention is:unread', 'reason', 'assign'), 'is:unread reason:assign')
  assert.equal(setTerm('reason:mention is:unread', 'reason', ''), 'is:unread')
})

test('countRepos sorts by count, nextAfter falls back to the previous one', () => {
  const list = [n({ id: 'a', repo: 'x/b' }), n({ id: 'b', repo: 'x/a' }), n({ id: 'c', repo: 'x/a' })]
  assert.deepEqual(countRepos(list), [
    ['x/a', 2],
    ['x/b', 1],
  ])
  assert.equal(nextAfter(list, 'a'), 'b')
  assert.equal(nextAfter(list, 'c'), 'b')
  assert.equal(nextAfter([list[0]], 'a'), null)
})
