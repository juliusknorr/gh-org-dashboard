import type { Notification, NotificationAction, SyncStatus } from '../shared/types.ts'
import { allNotifications, getMeta, getNotification, putNotifications, setMeta } from './db.ts'
import { COMMON_FIELDS, HttpError, ISSUE_FIELDS, PR_FIELDS, githubGet, graphql, rest, toItem, type RawNode } from './sync.ts'

const API = 'https://api.github.com'
const PAGE_SIZE = 50
const RESOLVE_BATCH = 25
const RESOLVE_CONCURRENCY = 3
const SINCE_OVERLAP_MS = 2 * 60 * 1000
const MAX_PAGES = 40
const FULL_REFRESH_MS = 10 * 60 * 1000

export type RawThread = {
  id: string
  reason: string
  unread: boolean
  updated_at: string
  last_read_at: string | null
  subject: { title: string; url: string | null; type: string }
  repository: { full_name: string; html_url: string }
}

const status: SyncStatus = { running: false, lastSyncAt: getMeta('notifications:polledAt'), error: null }
export const notificationSyncStatus = (): SyncStatus => ({ ...status })

export function subjectNumber(subjectUrl: string | null): number | null {
  const match = subjectUrl?.match(/\/(?:issues|pulls|discussions)\/(\d+)$/)
  return match ? Number(match[1]) : null
}

export function htmlUrl(raw: RawThread): string {
  const number = subjectNumber(raw.subject.url)
  const base = raw.repository.html_url
  if (number === null) return raw.subject.type === 'Release' ? `${base}/releases` : base
  const kind = { PullRequest: 'pull', Discussion: 'discussions' }[raw.subject.type] ?? 'issues'
  return `${base}/${kind}/${number}`
}

// Done threads come back on new activity, so done only sticks while nothing newer happened.
export function toNotification(raw: RawThread, prev: Notification | null): Notification {
  return {
    id: raw.id,
    reason: raw.reason,
    unread: raw.unread,
    updatedAt: raw.updated_at,
    lastReadAt: raw.last_read_at,
    doneAt: prev?.doneAt && prev.doneAt >= raw.updated_at ? prev.doneAt : null,
    repo: raw.repository.full_name,
    subjectType: raw.subject.type,
    title: raw.subject.title,
    url: htmlUrl(raw),
    number: subjectNumber(raw.subject.url),
    item: prev?.item ?? null,
    itemFetchedAt: prev?.itemFetchedAt ?? null,
    brief: prev?.brief ?? null,
  }
}

async function fetchThreads(query: string, etag?: string | null): Promise<{ threads: RawThread[]; etag: string | null; complete: boolean } | null> {
  const threads: RawThread[] = []
  let url: string | null = `${API}/notifications?per_page=${PAGE_SIZE}${query}`
  let firstEtag: string | null = null
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await githubGet(url, page === 0 && etag ? { 'if-none-match': etag } : {})
    if (res.status === 304) return null
    if (!res.ok) throw new HttpError(res.status === 403 ? 403 : 502, `GitHub HTTP ${res.status} on notifications: ${(await res.text()).slice(0, 200)}`)
    if (page === 0) firstEtag = res.headers.get('etag')
    threads.push(...((await res.json()) as RawThread[]))
    url = res.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null
  }
  return { threads, etag: firstEtag, complete: !url }
}

const needsItem = (n: Notification) => (n.subjectType === 'Issue' || n.subjectType === 'PullRequest') && n.number !== null && (!n.itemFetchedAt || n.itemFetchedAt < n.updatedAt)

const SUBJECT_FIELDS = `__typename ... on Issue { ${COMMON_FIELDS} ${ISSUE_FIELDS} } ... on PullRequest { ${COMMON_FIELDS} ${PR_FIELDS} }`

async function fetchSubjects(batch: Notification[]): Promise<(RawNode | null)[]> {
  const vars = batch.map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`).join(', ')
  const fields = batch.map((_, i) => `n${i}: repository(owner: $o${i}, name: $r${i}) { issueOrPullRequest(number: $n${i}) { ${SUBJECT_FIELDS} } }`).join('\n')
  const variables = Object.fromEntries(
    batch.flatMap((n, i) => {
      const [owner, name] = n.repo.split('/')
      return [
        [`o${i}`, owner],
        [`r${i}`, name],
        [`n${i}`, n.number],
      ]
    }),
  )
  const data = await graphql<Record<string, { issueOrPullRequest: RawNode | null } | null>>(`query(${vars}) { ${fields} }`, variables, 2)
  return batch.map((_, i) => data[`n${i}`]?.issueOrPullRequest ?? null)
}

// One deleted repo or missing permission fails the whole batch, so a failed batch is retried item by item.
// Failed lookups (undefined, unlike null for not found) keep itemFetchedAt unset and are retried on the next poll.
async function resolveBatch(batch: Notification[]): Promise<void> {
  const nodes = await fetchSubjects(batch).catch(() => Promise.all(batch.map((n) => fetchSubjects([n]).then((r) => r[0], () => undefined))))
  const fetchedAt = new Date().toISOString()
  // Re-read so actions taken while this batch was in flight are kept.
  putNotifications(
    batch.flatMap((n, j) => {
      const current = getNotification(n.id)
      const node = nodes[j]
      if (!current || node === undefined) return []
      return [{ ...current, item: node ? toItem(current.repo, node) : current.item, itemFetchedAt: fetchedAt }]
    }),
  )
}

async function resolveItems(): Promise<void> {
  const pending = allNotifications().filter((n) => !n.doneAt && needsItem(n))
  const batches = Array.from({ length: Math.ceil(pending.length / RESOLVE_BATCH) }, (_, i) => pending.slice(i * RESOLVE_BATCH, (i + 1) * RESOLVE_BATCH))
  const worker = async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) await resolveBatch(batch)
  }
  await Promise.all(Array.from({ length: RESOLVE_CONCURRENCY }, worker))
}

export async function runNotificationSync(): Promise<void> {
  const startedAt = new Date().toISOString()
  const polledAt = getMeta('notifications:polledAt')
  // New activity lands on the first page, so its ETag (a 304 costs no rate limit) tells whether anything new arrived.
  // Threads read elsewhere can sit on later pages, so a full refresh runs every few minutes anyway.
  const fullAt = getMeta('notifications:fullAt')
  const full = !fullAt || Date.now() - Date.parse(fullAt) > FULL_REFRESH_MS
  const unread = await fetchThreads('', full ? null : getMeta('notifications:etag'))
  const changed = polledAt ? await fetchThreads(`&all=true&since=${new Date(Date.parse(polledAt) - SINCE_OVERLAP_MS).toISOString()}`) : null
  const threads = new Map([...(changed?.threads ?? []), ...(unread?.threads ?? [])].map((t) => [t.id, t]))
  const updates: Notification[] = [...threads.values()].map((t) => toNotification(t, getNotification(t.id)))
  if (unread?.complete) {
    // Threads read elsewhere (github.com, mail) drop out of the unread list.
    const stillUnread = new Set(unread.threads.map((t) => t.id))
    updates.push(...allNotifications().filter((n) => n.unread && !stillUnread.has(n.id) && !threads.has(n.id)).map((n) => ({ ...n, unread: false })))
  }
  putNotifications(updates)
  if (unread) setMeta('notifications:etag', unread.etag ?? '')
  if (full) setMeta('notifications:fullAt', startedAt)
  setMeta('notifications:polledAt', startedAt)
  await resolveItems()
}

export function syncNotifications(): SyncStatus {
  if (!status.running) {
    status.running = true
    runNotificationSync()
      .then(() => {
        status.error = null
        status.lastSyncAt = new Date().toISOString()
      })
      .catch((err: Error) => {
        console.error('notification sync failed:', err)
        status.error = (err as HttpError).status === 403 ? `${err.message}. The token needs the notifications or repo scope.` : err.message
      })
      .finally(() => (status.running = false))
  }
  return notificationSyncStatus()
}

export const inboxNotifications = () => allNotifications().filter((n) => !n.doneAt)

export async function applyAction(id: string, action: NotificationAction): Promise<void> {
  const n = getNotification(id)
  if (!n) throw new HttpError(404, 'Unknown notification')
  const thread = `/notifications/threads/${encodeURIComponent(id)}`
  if (action === 'mute') await rest('PUT', `${thread}/subscription`, { ignored: true })
  if (action === 'read') await rest('PATCH', thread, undefined)
  else await rest('DELETE', thread, undefined)
  const now = new Date().toISOString()
  const current = getNotification(id) ?? n
  putNotifications([{ ...current, unread: false, doneAt: action === 'read' ? current.doneAt : now }])
}

export async function notificationActions(ids: string[], action: NotificationAction): Promise<{ done: string[]; failed: Record<string, string> }> {
  const done: string[] = []
  const failed: Record<string, string> = {}
  let next = 0
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]
      await applyAction(id, action).then(
        () => done.push(id),
        (err: Error) => (failed[id] = err.message),
      )
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return { done, failed }
}
