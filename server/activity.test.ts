import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'activity-test-'))
writeFileSync(join(dir, 'presets.json'), JSON.stringify({ office: { sources: ['my-org'], core: ['alice', 'my-org/devs'] } }))
process.env.DATA_DIR = dir
process.env.PRESETS_FILE = join(dir, 'presets.json')
process.env.GITHUB_TOKEN = 'test'

const queries: { query: string; variables: Record<string, unknown> }[] = []
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  const { query, variables } = JSON.parse(String(init.body))
  queries.push({ query, variables })
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  if (variables.login === 'broken') return json({ errors: [{ message: 'Something went wrong while executing your query' }] })
  if (query.includes('team(slug')) return json({ data: { organization: { team: { members: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ login: 'bob' }, { login: 'alice' }] } } } } })
  const empty = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }
  if (query.includes('pullRequestReviewContributions')) {
    const nodes = [{ occurredAt: '2026-11-01T00:00:00Z', pullRequest: { url: 'https://github.com/my-org/app/pull/1', repository: { nameWithOwner: 'my-org/app' } } }]
    return json({ data: { user: { contributionsCollection: { pullRequestReviewContributions: { ...empty, nodes } } } } })
  }
  return json({ data: { user: { issueComments: empty } } })
}) as typeof fetch

const { activity } = await import('./activity.ts')
const { presetCore } = await import('./sync.ts')

test('a member whose GitHub query fails does not fail the others', async () => {
  const result = await activity(['alice', 'broken'], '2026-10-01T00:00:00Z', ['my-org/app'])
  assert.equal(result.broken, null)
  assert.equal(result.alice?.reviewed, 1)
})

test('org/team core entries expand to team members, including child teams', async () => {
  const { core, teams } = await presetCore()
  assert.deepEqual(teams.office, { 'my-org/devs': ['bob', 'alice'] })
  assert.deepEqual(core.office, ['alice', 'bob'])
  const teamQuery = queries.find((q) => q.query.includes('team(slug'))!
  assert.match(teamQuery.query, /membership: ALL/)
  assert.deepEqual([teamQuery.variables.org, teamQuery.variables.slug], ['my-org', 'devs'])
})
