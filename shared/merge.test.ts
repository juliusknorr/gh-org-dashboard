import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeBlockers, mergeOptions, mergeableOnceApproved } from './merge.ts'
import type { Item, ItemDetails, PrDetails } from './types.ts'

const details = (item: Partial<Item> = {}, pr: Partial<PrDetails> = {}): ItemDetails => ({
  item: { type: 'pr', state: 'open', draft: false, ci: 'SUCCESS', reviewDecision: 'APPROVED', ...item } as Item,
  bodyHTML: '',
  comments: [],
  totalComments: 0,
  viewerCanClose: true,
  viewer: 'me',
  pr: { mergeable: 'MERGEABLE', reviews: [], autoMergeAllowed: true, autoMerge: null, mergeStateStatus: 'BLOCKED', ...pr } as PrDetails,
})

test('mergeBlockers', () => {
  assert.deepEqual(mergeBlockers(details()), { hard: [], soft: [] })
  assert.deepEqual(mergeBlockers(details({ reviewDecision: null }, { reviews: [{ author: 'a', state: 'APPROVED', submittedAt: null }] })), { hard: [], soft: [] })
  assert.deepEqual(mergeBlockers(details({ reviewDecision: null, ci: null })), { hard: [], soft: ['No CI results', 'Not approved'] })
  assert.deepEqual(mergeBlockers(details({ ci: 'FAILURE', reviewDecision: 'CHANGES_REQUESTED' })).soft, ['CI is failure', 'Changes requested'])
  assert.deepEqual(mergeBlockers(details({ draft: true }, { mergeable: 'CONFLICTING' })).hard, ['Pull request is a draft', 'Merge conflicts with the base branch'])
})

test('mergeableOnceApproved', () => {
  assert.equal(mergeableOnceApproved(details()), true)
  assert.equal(mergeableOnceApproved(details({ reviewDecision: 'REVIEW_REQUIRED' })), true)
  assert.equal(mergeableOnceApproved(details({ reviewDecision: 'CHANGES_REQUESTED' })), false)
  assert.equal(mergeableOnceApproved(details({ ci: 'PENDING' })), false)
  assert.equal(mergeableOnceApproved(details({}, { mergeable: 'UNKNOWN' })), false)
  assert.equal(mergeableOnceApproved(details({}, { mergeable: 'CONFLICTING' })), false)
})

test('mergeOptions prefers approving over force merging', () => {
  const pending = { reviewDecision: 'REVIEW_REQUIRED', author: 'them' } as const
  assert.deepEqual(mergeOptions(details()), ['merge'])
  assert.deepEqual(mergeOptions(details(pending)), ['approve-merge', 'force'])
  assert.deepEqual(mergeOptions(details({ ...pending, ci: 'PENDING' })), ['approve-auto-merge', 'force'])
  assert.deepEqual(mergeOptions(details({ ...pending, ci: 'PENDING', author: 'me' })), ['auto-merge', 'force'])
  const approvedByMe: Partial<PrDetails> = { reviews: [{ author: 'me', state: 'APPROVED', submittedAt: null }] }
  assert.deepEqual(mergeOptions(details(pending, { ...approvedByMe })), ['auto-merge', 'force'])
  assert.deepEqual(mergeOptions(details({ ...pending, ci: 'PENDING' }, { autoMerge: { enabledBy: 'me', method: 'SQUASH' } })), ['disable-auto-merge', 'force'])
  assert.deepEqual(mergeOptions(details({ ...pending, ci: 'FAILURE', reviewDecision: 'CHANGES_REQUESTED' })), ['auto-merge', 'force'])
  assert.deepEqual(mergeOptions(details(pending, { autoMerge: { enabledBy: 'me', method: 'SQUASH' } })), ['approve-merge', 'disable-auto-merge', 'force'])
  assert.deepEqual(mergeOptions(details({ ...pending, ci: 'PENDING' }, { mergeStateStatus: 'UNSTABLE' })), ['force'])
  assert.deepEqual(mergeOptions(details({ ci: 'FAILURE' }, { autoMergeAllowed: false })), ['force'])
  assert.deepEqual(mergeOptions(details({}, { mergeable: 'CONFLICTING' })), [])
  assert.deepEqual(mergeOptions(details({ state: 'merged' })), [])
})
