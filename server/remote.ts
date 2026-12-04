import { timingSafeEqual } from 'node:crypto'

export const KEY_COOKIE = 'dashboard_key'
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60

// Browsers fetch the manifest and home screen icon without cookies.
const PUBLIC = new Set(['/manifest.json', '/icon.png'])
// Phones may read everything but the key, and only post what triage, review and merge need. Settings, presets,
// agent sessions and Finder stay on the Mac. AI reviews run read-only agents on the Mac and are allowed on purpose.
const REMOTE_POSTS = [/^\/api\/items\/[\w=-]{1,100}\/(actions|review)$/, /^\/api\/(markdown|read|views|sync|reviews\/prune)$/]

type RemoteRequest = { method?: string; url?: string; headers: { cookie?: string; 'content-type'?: string } }

export type Gate =
  | { status: 'ok' }
  | { status: 'login'; error?: string }
  | { status: 'redirect'; location: string; cookie: string }
  | { status: 'unauthorized' }
  | { status: 'forbidden' }

const matches = (value: string | null | undefined, key: string) => {
  if (!value) return false
  const a = Buffer.from(value)
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

const cookieKey = (cookie = '') => cookie.match(new RegExp(`(?:^|;\\s*)${KEY_COOKIE}=([^;]+)`))?.[1]

export function remoteGate(req: RemoteRequest, key: string): Gate {
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://remote')
  const api = pathname.startsWith('/api/')
  const read = req.method === 'GET' || req.method === 'HEAD'
  const given = searchParams.get('key')
  if (given !== null && read && !api) {
    if (!matches(given, key)) return { status: 'login', error: 'Wrong key' }
    const location = `/${pathname.replace(/^\/+/, '')}`
    return { status: 'redirect', location, cookie: `${KEY_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}` }
  }
  if (PUBLIC.has(pathname) && read) return { status: 'ok' }
  if (!matches(cookieKey(req.headers.cookie), key)) return api ? { status: 'unauthorized' } : { status: 'login' }
  if (read) return pathname === '/api/remote' ? { status: 'forbidden' } : { status: 'ok' }
  const allowed = req.method === 'POST' && req.headers['content-type'] === 'application/json' && REMOTE_POSTS.some((r) => r.test(pathname))
  return allowed ? { status: 'ok' } : { status: 'forbidden' }
}
