import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { AiReview, Item, Notification } from '../shared/types.ts'

export const dataDir = process.env.DATA_DIR ? pathToFileURL(`${process.env.DATA_DIR}/`) : new URL('../data/', import.meta.url)
mkdirSync(dataDir, { recursive: true })

const db = new DatabaseSync(fileURLToPath(new URL('dashboard.db', dataDir)), { timeout: 5000 })
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, repo TEXT NOT NULL, updated_at TEXT NOT NULL, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS items_updated_at ON items (updated_at DESC);
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS reads (id TEXT PRIMARY KEY, read_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_reviews (id TEXT PRIMARY KEY, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, item_id TEXT, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS notifications_item_id ON notifications (item_id);
`)

const SCHEMA_VERSION = '5'

const upsertStmt = db.prepare(
  'INSERT INTO items (id, repo, updated_at, json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET repo = excluded.repo, updated_at = excluded.updated_at, json = excluded.json WHERE excluded.updated_at >= items.updated_at',
)
const allStmt = db.prepare('SELECT json, read_at FROM items LEFT JOIN reads USING (id) ORDER BY updated_at DESC')
const markReadStmt = db.prepare(
  'INSERT INTO reads (id, read_at) SELECT id, updated_at FROM items WHERE id IN (SELECT value FROM json_each(?)) ON CONFLICT(id) DO UPDATE SET read_at = excluded.read_at RETURNING id, read_at',
)
const markUnreadStmt = db.prepare('DELETE FROM reads WHERE id IN (SELECT value FROM json_each(?))')
const readAtStmt = db.prepare('SELECT read_at FROM reads WHERE id = ?')
const deleteStmt = db.prepare('DELETE FROM items WHERE id = ?')
const deleteOutsideStmt = db.prepare('DELETE FROM items WHERE lower(repo) NOT IN (SELECT lower(value) FROM json_each(?))')
const deleteWatermarksOutsideStmt = db.prepare(
  "DELETE FROM meta WHERE key LIKE 'repo:%:updatedAt' AND lower(substr(key, 6, length(key) - 15)) NOT IN (SELECT lower(value) FROM json_each(?))",
)
const deleteAdvisoriesStmt = db.prepare(
  "DELETE FROM items WHERE json_extract(json, '$.type') = 'advisory' AND lower(repo) IN (SELECT lower(value) FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?))",
)
const getReviewStmt = db.prepare('SELECT json FROM ai_reviews WHERE id = ?')
const allReviewsStmt = db.prepare('SELECT ai_reviews.id, ai_reviews.json, items.json AS item FROM ai_reviews LEFT JOIN items USING (id)')
const deleteReviewStmt = db.prepare('DELETE FROM ai_reviews WHERE id = ?')
const setReviewStmt = db.prepare('INSERT INTO ai_reviews (id, json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json')
const getNotificationStmt = db.prepare('SELECT json FROM notifications WHERE id = ?')
const notificationsStmt = db.prepare('SELECT json FROM notifications ORDER BY updated_at DESC')
const notificationsByItemStmt = db.prepare('SELECT json FROM notifications WHERE item_id = ?')
const putNotificationStmt = db.prepare(
  'INSERT INTO notifications (id, updated_at, item_id, json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, item_id = excluded.item_id, json = excluded.json',
)
const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?')
const setMetaStmt = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')

export function upsertItems(items: Item[]): void {
  db.exec('BEGIN')
  try {
    for (const item of items) upsertStmt.run(item.id, item.repo, item.updatedAt, JSON.stringify(item))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function allItems(): Item[] {
  return allStmt.all().map((row) => ({ ...(JSON.parse(row.json as string) as Item), readAt: (row.read_at as string | null) ?? null }))
}

export function readAt(id: string): string | null {
  return (readAtStmt.get(id)?.read_at as string | undefined) ?? null
}

export function markRead(ids: string[], read: boolean): Record<string, string | null> {
  if (!read) {
    markUnreadStmt.run(JSON.stringify(ids))
    return Object.fromEntries(ids.map((id) => [id, null]))
  }
  return Object.fromEntries(markReadStmt.all(JSON.stringify(ids)).map((row) => [row.id as string, row.read_at as string]))
}

export function deleteItem(id: string): void {
  deleteStmt.run(id)
}

export function deleteItemsOutside(repos: string[]): void {
  deleteWatermarksOutsideStmt.run(JSON.stringify(repos))
  const { changes } = deleteOutsideStmt.run(JSON.stringify(repos))
  if (changes) console.log(`removed ${changes} items from repos no longer in a preset`)
}

export function replaceAdvisories(repos: string[], items: Item[]): void {
  upsertItems(items)
  deleteAdvisoriesStmt.run(JSON.stringify(repos), JSON.stringify(items.map((i) => i.id)))
}

export function getAiReview(id: string): AiReview | null {
  const json = getReviewStmt.get(id)?.json as string | undefined
  return json ? JSON.parse(json) : null
}

export function setAiReview(id: string, review: AiReview): void {
  setReviewStmt.run(id, JSON.stringify(review))
}

export function allAiReviews(): { id: string; review: AiReview; item: Item | null }[] {
  return allReviewsStmt.all().map((row) => ({
    id: row.id as string,
    review: JSON.parse(row.json as string),
    item: row.item ? JSON.parse(row.item as string) : null,
  }))
}

export function deleteAiReview(id: string): void {
  deleteReviewStmt.run(id)
}

function transaction(fn: () => void): void {
  db.exec('BEGIN')
  try {
    fn()
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

const parseNotification = (row: Record<string, unknown> | undefined): Notification | null => (row ? JSON.parse(row.json as string) : null)

export const getNotification = (id: string) => parseNotification(getNotificationStmt.get(id))
export const allNotifications = (): Notification[] => notificationsStmt.all().map((row) => parseNotification(row)!)
export const notificationsForItem = (itemId: string): Notification[] => notificationsByItemStmt.all(itemId).map((row) => parseNotification(row)!)

export function putNotifications(notifications: Notification[]): void {
  transaction(() => {
    for (const n of notifications) putNotificationStmt.run(n.id, n.updatedAt, n.item?.id ?? null, JSON.stringify(n))
  })
}

export function getMeta(key: string): string | null {
  return (getMetaStmt.get(key)?.value as string | undefined) ?? null
}

export function setMeta(key: string, value: string): void {
  setMetaStmt.run(key, value)
}

if (getMeta('schemaVersion') !== SCHEMA_VERSION) {
  db.prepare("DELETE FROM meta WHERE key LIKE 'repo:%:updatedAt'").run()
  setMeta('schemaVersion', SCHEMA_VERSION)
}
