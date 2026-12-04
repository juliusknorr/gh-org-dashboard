import type { Activity } from '../shared/types.ts'
import { HttpError, cached, graphql } from './sync.ts'

const CACHE_MS = 10 * 60 * 1000
const CONCURRENCY = 5
// ponytail: 100 per page times out on busy accounts ("Something went wrong")
const PAGE = 50
type PageInfo = { hasNextPage: boolean; endCursor: string | null }
type Target = { url: string; repo: string; at?: string }

const itemUrl = (url: string) => url.split('#')[0]

async function reviewed(login: string, from: string): Promise<Target[]> {
  const query = `query($login: String!, $from: DateTime!, $cursor: String, $page: Int!) {
    user(login: $login) { contributionsCollection(from: $from) { pullRequestReviewContributions(first: $page, after: $cursor) {
      pageInfo { hasNextPage endCursor } nodes { occurredAt pullRequest { url repository { nameWithOwner } } }
    } } }
  }`
  const targets: Target[] = []
  let cursor: string | null = null
  do {
    type Page = { pageInfo: PageInfo; nodes: { occurredAt: string; pullRequest: { url: string; repository: { nameWithOwner: string } } }[] }
    const data: { user: { contributionsCollection: { pullRequestReviewContributions: Page } } | null } = await graphql(query, { login, from, cursor, page: PAGE })
    const page = data.user?.contributionsCollection.pullRequestReviewContributions
    targets.push(...(page?.nodes ?? []).map((n) => ({ url: n.pullRequest.url, repo: n.pullRequest.repository.nameWithOwner, at: n.occurredAt })))
    cursor = page?.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
  } while (cursor)
  return targets
}

async function commented(login: string, from: string): Promise<Target[]> {
  const query = `query($login: String!, $cursor: String, $page: Int!) {
    user(login: $login) { issueComments(first: $page, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor } nodes { url createdAt updatedAt repository { nameWithOwner } }
    } }
  }`
  const targets: Target[] = []
  let cursor: string | null = null
  do {
    type Node = { url: string; createdAt: string; updatedAt: string; repository: { nameWithOwner: string } }
    const data: { user: { issueComments: { pageInfo: PageInfo; nodes: Node[] } } | null } = await graphql(query, { login, cursor, page: PAGE })
    const page = data.user?.issueComments
    const nodes = page?.nodes ?? []
    targets.push(...nodes.filter((n) => n.createdAt >= from).map((n) => ({ url: itemUrl(n.url), repo: n.repository.nameWithOwner })))
    cursor = page?.pageInfo.hasNextPage && nodes.at(-1)!.updatedAt >= from ? page.pageInfo.endCursor : null
  } while (cursor)
  return targets
}

const load = (login: string, from: string) =>
  cached(`activity ${login.toLowerCase()} ${from}`, CACHE_MS, () =>
    Promise.all([reviewed(login, from), commented(login, from)]).then(
      ([r, c]) => ({ reviewed: r, commented: c }),
      (err) => {
        if (err instanceof HttpError && err.status === 404) return { reviewed: [], commented: [] }
        throw err
      },
    ),
  ).catch((err) => {
    console.warn(`activity ${login}: ${err.message}`)
    return null
  })

const inScope = (targets: Target[], repos: Set<string>) => targets.filter((t) => repos.has(t.repo.toLowerCase()))
const distinct = (targets: Target[]) => new Set(targets.map((t) => t.url)).size

export async function activity(logins: string[], from: string, repos: string[]): Promise<Record<string, Activity | null>> {
  const scope = new Set(repos.map((r) => r.toLowerCase()))
  const results: Awaited<ReturnType<typeof load>>[] = []
  let next = 0
  // GitHub fails with "Something went wrong" on ~100 parallel contributionsCollection queries, so a small pool works through the list
  const worker = async () => {
    while (next < logins.length) {
      const i = next++
      results[i] = await load(logins[i], from)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return Object.fromEntries(
    logins.map((login, i) => {
      const result = results[i]
      if (!result) return [login, null]
      const reviewed = inScope(result.reviewed, scope)
      return [login, { reviewed: distinct(reviewed), commented: distinct(inScope(result.commented, scope)), reviews: reviewed.map((t) => ({ url: t.url, at: t.at! })) }]
    }),
  )
}
