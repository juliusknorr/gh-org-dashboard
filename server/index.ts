import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENTS, TERMINALS, type AiReviewRequest, type ItemsResponse, type LaunchRequest, type SavedView, type Settings } from '../shared/types.ts'
import { allItems, dataDir, getMeta, markRead, setMeta } from './db.ts'
import { fetchDetails, fetchRepoOptions, parseAction, renderMarkdown, runAction } from './items.ts'
import { checkoutOptions, getSettings, launch, setSettings } from './launch.ts'
import { getReview, listReviews, pruneReview, startReview } from './review.ts'
import { activity } from './activity.ts'
import { remoteGate } from './remote.ts'
import { HttpError, LOGIN, configDir, getPresets, getSyncStatus, isOrgMember, presetCore, presetRepos, savePresets, startSync, viewerLogin } from './sync.ts'

const PORT = Number(process.env.PORT ?? 3001)
const REMOTE_PORT = Number(process.env.REMOTE_PORT) || 0
const REMOTE_HOST = process.env.REMOTE_HOST ?? '0.0.0.0'
const dataPath = fileURLToPath(dataDir).replace(/\/$/, '')
const folders = [
  { name: 'Config', path: configDir, files: 'presets.json, mapping.json, .env' },
  ...(dataPath === configDir ? [] : [{ name: 'Data', path: dataPath, files: 'dashboard.db, launch scripts' }]),
]
const SYNC_INTERVAL_MS = 5 * 60 * 1000
const distDir = fileURLToPath(new URL('../web/dist/', import.meta.url))

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

function sendJson(res: ServerResponse, body: unknown, statusCode = 200): void {
  res.writeHead(statusCode, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const MAX_BODY_BYTES = 256 * 1024
const MAX_VIEWS = 100
const NAME = /^[\w.-]{0,100}$/

function parseSettings(body: unknown): Settings {
  const s = (body ?? {}) as Record<string, unknown>
  if (!isShortText(s.reposDir, 500) || !s.reposDir.trim()) throw new HttpError(400, 'Repository folder must be a path')
  if (typeof s.superproject !== 'string' || !NAME.test(s.superproject)) throw new HttpError(400, 'Superproject must be a repository name or empty')
  if (!isShortText(s.reviewPrompt, 5000) || !s.reviewPrompt.trim()) throw new HttpError(400, 'Review prompt must not be empty')
  if (!TERMINALS.includes(s.terminal as Settings['terminal'])) throw new HttpError(400, `Terminal must be one of ${TERMINALS.join(', ')}`)
  if (!AGENTS.includes(s.agent as Settings['agent'])) throw new HttpError(400, `Agent must be one of ${AGENTS.join(', ')}`)
  if (!isShortText(s.agentCommand, 1000)) throw new HttpError(400, 'Agent command must be at most 1000 characters')
  if (s.agent === 'custom' && !s.agentCommand.includes('{prompt}')) throw new HttpError(400, 'A custom agent command needs a {prompt} placeholder')
  if (!isShortText(s.reviewCommand, 1000)) throw new HttpError(400, 'Review command must be at most 1000 characters')
  if (s.reviewCommand.trim() && !s.reviewCommand.includes('{prompt}')) throw new HttpError(400, 'A review command needs a {prompt} placeholder')
  return {
    terminal: s.terminal as Settings['terminal'],
    agent: s.agent as Settings['agent'],
    agentCommand: s.agentCommand.trim(),
    reposDir: s.reposDir.trim(),
    superproject: s.superproject,
    reviewPrompt: s.reviewPrompt.trim(),
    reviewCommand: s.reviewCommand.trim(),
  }
}

const isShortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

const MAX_READ_IDS = 5000

function parseRead(body: unknown): { ids: string[]; read: boolean } {
  const { ids, read } = (body ?? {}) as Record<string, unknown>
  if (!Array.isArray(ids) || ids.length > MAX_READ_IDS || !ids.every((id) => isShortText(id, 100))) {
    throw new HttpError(400, `ids must be an array of at most ${MAX_READ_IDS} item ids`)
  }
  if (typeof read !== 'boolean') throw new HttpError(400, 'read must be a boolean')
  return { ids, read }
}

function parseReviewRequest(body: unknown): AiReviewRequest {
  const { question, fresh, dir } = (body ?? {}) as Record<string, unknown>
  if (question !== undefined && (!isShortText(question, 5000) || !question.trim())) throw new HttpError(400, 'question must be a non-empty string of at most 5000 characters')
  if (fresh !== undefined && typeof fresh !== 'boolean') throw new HttpError(400, 'fresh must be a boolean')
  if (dir !== undefined && !isShortText(dir, 1000)) throw new HttpError(400, 'dir must be a path')
  return { question: question?.trim(), fresh, dir }
}

function parseViews(body: unknown): SavedView[] {
  if (!Array.isArray(body) || body.length > MAX_VIEWS) throw new HttpError(400, `Body must be an array of at most ${MAX_VIEWS} views`)
  return body.map((v) => {
    if (!v || !isShortText(v.name, 100) || !v.name.trim() || !isShortText(v.search, 2000) || !(v.preset === null || isShortText(v.preset, 100))) {
      throw new HttpError(400, 'Each view needs a name, a search string and a preset or null')
    }
    return { name: v.name.trim(), search: v.search, preset: v.preset }
  })
}
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1'])

const isLocal = (value: string | undefined) => {
  try {
    return !!value && LOCAL_HOSTNAMES.has(new URL(value.includes('://') ? value : `http://${value}`).hostname)
  } catch {
    return false
  }
}

const DEV_PORT = 5173
const TRUSTED_ORIGINS = new Set(
  [PORT, DEV_PORT].flatMap((port) => [`http://localhost:${port}`, `http://127.0.0.1:${port}`]),
)

const isTrustedPost = (req: IncomingMessage) => TRUSTED_ORIGINS.has(req.headers.origin ?? '') && req.headers['content-type'] === 'application/json'

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
  } catch {
    throw new HttpError(400, 'Invalid JSON')
  }
}

const REMOTE_KEY = 'remoteKey'
const newRemoteKey = () => {
  const key = randomBytes(24).toString('base64url')
  setMeta(REMOTE_KEY, key)
  return key
}
const remoteKey = () => getMeta(REMOTE_KEY) ?? newRemoteKey()

function remoteInfo(key: string) {
  const name = hostname().replace(/\.local$/, '')
  const ips = Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address))
  const urls = REMOTE_PORT ? [`${name}.local`, ...ips].map((host) => `http://${host}:${REMOTE_PORT}/?key=${key}`) : []
  return { port: REMOTE_PORT, urls }
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

function sendLogin(res: ServerResponse, error?: string): void {
  res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CONTENT_SECURITY_POLICY, 'referrer-policy': 'no-referrer' })
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>GitHub org dashboard</title></head>
<body style="font: 16px/1.4 system-ui, sans-serif; margin: 2rem 1rem; max-width: 30rem">
<h1 style="font-size: 1.3rem">Phone access</h1>
<p>Open the link from Settings → Phone access on the Mac, or paste the key here.</p>
${error ? `<p role="alert" style="color: #cf222e">${escapeHtml(error)}</p>` : ''}
<form method="get"><input name="key" type="password" autocomplete="off" aria-label="Access key" required style="font: inherit; width: 100%; padding: 0.4rem"> <button style="font: inherit; margin-top: 0.5rem">Open dashboard</button></form>
</body></html>`)
}

async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
  const filePath = normalize(join(distDir, decodeURIComponent(pathname)))
  const candidate = filePath.startsWith(distDir) && !filePath.endsWith(sep) ? filePath : join(distDir, 'index.html')
  for (const path of [candidate, join(distDir, 'index.html')]) {
    try {
      const data = await readFile(path)
      const type = contentTypes[extname(path)] ?? 'application/octet-stream'
      res.writeHead(200, { 'content-type': type, ...(type.startsWith('text/html') && { 'content-security-policy': CONTENT_SECURITY_POLICY }) })
      res.end(data)
      return
    } catch {}
  }
  res.writeHead(404).end('Not found')
}

async function handle(req: IncomingMessage, res: ServerResponse, remote: boolean): Promise<void> {
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
  const itemRoute = pathname.match(/^\/api\/items\/([\w=-]{1,100})(\/actions|\/review)?$/)
  const optionsRoute = pathname.match(/^\/api\/repos\/([^/]+)\/options$/)
  const optionsRepo = optionsRoute && decodeURIComponent(optionsRoute[1])
  try {
    if (remote) {
      const gate = remoteGate(req, remoteKey())
      if (gate.status === 'login') return sendLogin(res, gate.error)
      if (gate.status === 'redirect') return void res.writeHead(303, { location: gate.location, 'set-cookie': gate.cookie, 'referrer-policy': 'no-referrer' }).end()
      if (gate.status === 'unauthorized') return sendJson(res, { error: 'Unauthorized' }, 401)
      if (gate.status === 'forbidden') return sendJson(res, { error: 'Only available on the Mac' }, 403)
    } else if (pathname.startsWith('/api/')) {
      if (!isLocal(req.headers.host) || (req.method === 'POST' && !isTrustedPost(req))) return sendJson(res, { error: 'Forbidden' }, 403)
    }
    if (pathname === '/api/items' && req.method === 'GET') {
      const items = allItems().map((i) => ({ ...i, member: isOrgMember(i.repo, i.author) }))
      const body: ItemsResponse = { presets: presetRepos(), core: presetCore(), settings: getSettings(), items, sync: getSyncStatus(), viewer: await viewerLogin() }
      return sendJson(res, body)
    }
    if (itemRoute && !itemRoute[2] && req.method === 'GET') return sendJson(res, await fetchDetails(itemRoute[1]))
    if (itemRoute?.[2] === '/review' && req.method === 'GET') return sendJson(res, getReview(itemRoute[1]))
    if (itemRoute?.[2] === '/review' && req.method === 'POST') {
      const item = allItems().find((i) => i.id === itemRoute[1])
      if (!item) throw new HttpError(404, 'Unknown item')
      return sendJson(res, await startReview(item, parseReviewRequest(await readJson(req))))
    }
    if (itemRoute?.[2] === '/actions' && req.method === 'POST') return sendJson(res, await runAction(itemRoute[1], parseAction(await readJson(req))))
    if (optionsRepo && req.method === 'GET') return sendJson(res, await fetchRepoOptions(optionsRepo))
    if (pathname === '/api/markdown' && req.method === 'POST') return sendJson(res, await renderMarkdown(await readJson(req)))
    if (pathname === '/api/activity' && req.method === 'GET') {
      const logins = (searchParams.get('logins') ?? '').split(',')
      const from = searchParams.get('from') ?? ''
      const org = searchParams.get('org')?.toLowerCase()
      const repos = presetRepos()[searchParams.get('preset') ?? '']?.filter((r) => !org || r.toLowerCase().startsWith(`${org}/`))
      if (!repos || logins.length > 100 || !logins.every((l) => LOGIN.test(l)) || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
        throw new HttpError(400, 'Expects a preset, up to 100 comma separated logins and a from date')
      }
      return sendJson(res, await activity(logins, `${from}T00:00:00Z`, repos))
    }
    if (pathname === '/api/presets' && req.method === 'GET') return sendJson(res, getPresets())
    if (pathname === '/api/presets' && req.method === 'POST') return sendJson(res, await savePresets(await readJson(req)))
    if (pathname === '/api/settings' && req.method === 'GET') return sendJson(res, getSettings())
    if (pathname === '/api/settings' && req.method === 'POST') {
      const settings = parseSettings(await readJson(req))
      setSettings(settings)
      return sendJson(res, settings)
    }
    if (pathname === '/api/views' && req.method === 'GET') return sendJson(res, JSON.parse(getMeta('views') ?? '[]'))
    if (pathname === '/api/views' && req.method === 'POST') {
      const views = parseViews(await readJson(req))
      setMeta('views', JSON.stringify(views))
      return sendJson(res, views)
    }
    if (pathname === '/api/read' && req.method === 'POST') {
      const { ids, read } = parseRead(await readJson(req))
      return sendJson(res, markRead(ids, read))
    }
    if (pathname === '/api/reviews' && req.method === 'GET') return sendJson(res, listReviews())
    if (pathname === '/api/reviews/prune' && req.method === 'POST') {
      const { id } = await readJson<{ id?: unknown }>(req)
      if (!isShortText(id, 100)) throw new HttpError(400, 'id must be an item id')
      await pruneReview(id)
      return sendJson(res, listReviews())
    }
    if (pathname === '/api/remote' && req.method === 'GET') return sendJson(res, remoteInfo(remoteKey()))
    if (pathname === '/api/remote' && req.method === 'POST') return sendJson(res, remoteInfo(newRemoteKey()))
    if (pathname === '/api/sync' && req.method === 'GET') return sendJson(res, getSyncStatus())
    if (pathname === '/api/sync' && req.method === 'POST') return sendJson(res, startSync())
    if (pathname === '/api/folders' && req.method === 'GET') return sendJson(res, folders)
    if (pathname === '/api/folders/open' && req.method === 'POST') {
      const { name } = await readJson<{ name?: unknown }>(req)
      const folder = folders.find((f) => f.name === name)
      if (!folder) throw new HttpError(400, 'Unknown folder')
      execFile('open', [folder.path])
      return sendJson(res, folder)
    }
    if (pathname === '/api/checkouts' && req.method === 'GET') {
      const item = allItems().find((i) => i.id === searchParams.get('id'))
      return item ? sendJson(res, await checkoutOptions(item)) : sendJson(res, { error: 'Unknown item' }, 404)
    }
    if (pathname === '/api/launch' && req.method === 'POST') {
      const body = await readJson<LaunchRequest>(req)
      const item = allItems().find((i) => i.id === body.id)
      if (!item || typeof body.prompt !== 'string' || !body.prompt.trim()) return sendJson(res, { error: 'Unknown item or empty prompt' }, 400)
      try {
        const dir = typeof body.dir === 'string' ? body.dir : undefined
        return sendJson(res, await launch(item, { ...body, dir, worktree: body.worktree === true, remoteControl: body.remoteControl === true }))
      } catch (err) {
        if (err instanceof HttpError) throw err
        return sendJson(res, { error: (err as Error).message }, 500)
      }
    }
    if (pathname.startsWith('/api/')) return sendJson(res, { error: 'Not found' }, 404)
    await serveStatic(pathname, res)
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, { error: err.message, ...err.extra }, err.status)
    console.error(err)
    sendJson(res, { error: 'Internal error' }, 500)
  }
}

createServer((req, res) => handle(req, res, false)).listen(PORT, '127.0.0.1', () => console.log(`listening on http://localhost:${PORT}`))
if (REMOTE_PORT) createServer((req, res) => handle(req, res, true)).listen(REMOTE_PORT, REMOTE_HOST, () => console.log(`phone access on ${REMOTE_HOST}:${REMOTE_PORT}`))

startSync()
setInterval(startSync, SYNC_INTERVAL_MS)
