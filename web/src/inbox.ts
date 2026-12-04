import type { Notification } from '../../shared/types.ts'

export const REASON_FILTERS: [string, string][] = [
  ['', 'Inbox'],
  ['reason:participating', 'Participating'],
  ['reason:assign', 'Assigned'],
  ['reason:mention', 'Mentioned'],
  ['reason:team_mention', 'Team mentioned'],
  ['reason:review_requested', 'Review requested'],
  ['reason:author', 'Authored'],
  ['reason:subscribed', 'Subscribed'],
]

const NOT_PARTICIPATING = new Set(['subscribed', 'ci_activity', 'security_alert'])

type Term = { key: string; value: string; negate: boolean }

const unquote = (s: string) => s.replace(/^"(.*)"$/, '$1').toLowerCase()

export function parseQuery(query: string): { terms: Term[]; text: string[] } {
  const terms: Term[] = []
  const text: string[] = []
  for (const m of query.matchAll(/(-?)([a-z]+):("[^"]*"|\S+)|("[^"]*"|\S+)/gi)) {
    if (m[2]) terms.push({ key: m[2].toLowerCase(), value: unquote(m[3]), negate: m[1] === '-' })
    else text.push(unquote(m[4]))
  }
  return { terms, text }
}

const glob = (pattern: string, value: string) => (pattern.endsWith('/*') ? value.startsWith(pattern.slice(0, -1)) : value === pattern)

function matchesTerm(n: Notification, { key, value }: Term): boolean {
  const item = n.item
  const repo = n.repo.toLowerCase()
  switch (key) {
    case 'reason':
      return value === 'participating' ? !NOT_PARTICIPATING.has(n.reason) : n.reason === value
    case 'repo':
      return glob(value, repo)
    case 'org':
      return repo.startsWith(`${value}/`)
    case 'author':
      return (item?.author?.toLowerCase() ?? '') === value.replace(/^app\//, '').replace(/\[bot\]$/, '') || (value === 'bot' && !!item?.bot)
    case 'label':
      return !!item?.labels.some((l) => l.name.toLowerCase() === value)
    case 'type':
      return (item?.type ?? n.subjectType.toLowerCase()) === value || n.subjectType.toLowerCase() === value
    case 'action':
      return n.brief?.updatedAt === n.updatedAt && n.brief.action === value
    case 'is':
      if (value === 'unread') return n.unread
      if (value === 'read') return !n.unread
      if (value === 'bot') return !!item?.bot
      if (value === 'draft') return !!item?.draft
      if (value === 'summarized') return n.brief?.updatedAt === n.updatedAt
      return item?.state === value
    default:
      return true
  }
}

export function matchesQuery(n: Notification, query: string): boolean {
  const { terms, text } = parseQuery(query)
  const haystack = `${n.repo}#${n.number ?? ''} ${n.title}`.toLowerCase()
  return terms.every((t) => matchesTerm(n, t) !== t.negate) && text.every((word) => haystack.includes(word))
}

// Adding a term replaces one with the same key, so sidebar clicks switch the reason instead of stacking them.
export function setTerm(query: string, key: string, value: string): string {
  const kept = query.split(/\s+/).filter((part) => part && !part.toLowerCase().startsWith(`${key}:`))
  return [...kept, ...(value ? [`${key}:${value}`] : [])].join(' ')
}

export const hasTerm = (query: string, key: string, value: string) => parseQuery(query).terms.some((t) => t.key === key && t.value === value && !t.negate)

export function countRepos(notifications: Notification[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const n of notifications) counts.set(n.repo, (counts.get(n.repo) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export const nextAfter = (list: Notification[], id: string): string | null => {
  const index = list.findIndex((n) => n.id === id)
  return (list[index + 1] ?? list[index - 1])?.id ?? null
}
