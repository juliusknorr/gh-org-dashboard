import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { ArrowLeftIcon, BellIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, DotFillIcon, MuteIcon, SparkleFillIcon, SyncIcon, XIcon } from '@primer/octicons-react'
import type { BriefAction, Item, ItemDetails, Notification, NotificationAction, NotificationsResponse, Reaction } from '../../shared/types.ts'
import { Details } from './Details.tsx'
import { startAiReview } from './AiReviews.tsx'
import { StateIcon, Time, itemRef } from './format.tsx'
import { REASON_FILTERS, countRepos, hasTerm, matchesQuery, nextAfter, setTerm } from './inbox.ts'
import { ShortcutsDialog } from './Shortcuts.tsx'

const POLL_MS = 30_000
const BUSY_POLL_MS = 3_000
const PREFETCH = 3
const MAX_SUMMARIZE = 50
const MAX_REPOS = 20
const MAX_BULK = 500

const REACTION_EMOJI: [Reaction, string][] = [
  ['THUMBS_UP', '👍'],
  ['HOORAY', '🎉'],
  ['HEART', '❤️'],
  ['ROCKET', '🚀'],
  ['EYES', '👀'],
]

const ACTION_LABELS: Record<BriefAction, string> = {
  ack: 'Nothing to do',
  react: 'React',
  reply: 'Reply',
  review: 'Review',
  fix: 'Fix',
  'follow-up': 'Follow up',
  mute: 'Mute',
}

const REASON_LABELS: Record<string, string> = {
  assign: 'Assigned',
  author: 'Author',
  comment: 'Commented',
  ci_activity: 'CI activity',
  manual: 'Subscribed',
  mention: 'Mentioned',
  review_requested: 'Review requested',
  security_alert: 'Security alert',
  state_change: 'State change',
  subscribed: 'Watching',
  team_mention: 'Team mentioned',
}

const isFresh = (n: Notification) => n.brief?.updatedAt === n.updatedAt
const ref = (n: Notification) => (n.item ? itemRef(n.item) : `${n.repo}${n.number ? `#${n.number}` : ''}`)

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
  return json
}

function setParams(params: Record<string, string>, replace = false) {
  const search = new URLSearchParams(location.search)
  for (const [key, value] of Object.entries(params)) value ? search.set(key, value) : search.delete(key)
  const url = `/inbox${search.size ? `?${search}` : ''}`
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  dispatchEvent(new PopStateEvent('popstate'))
}

function useNotifications() {
  const [data, setData] = useState<NotificationsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Done and mute hide threads right away; a poll landing before GitHub answered must not bring them back.
  const pending = useRef(new Set<string>())
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications')
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
      const body: NotificationsResponse = await res.json()
      setData({ ...body, notifications: body.notifications.filter((n) => !pending.current.has(n.id)) })
      setError(null)
    } catch (e) {
      setError(String(e))
    }
  }, [])
  const busy = !!data && (data.sync.running || data.notifications.some((n) => n.briefStatus === 'running'))
  useEffect(() => {
    void load()
    const timer = setInterval(load, busy ? BUSY_POLL_MS : POLL_MS)
    return () => clearInterval(timer)
  }, [load, busy])
  const patch = useCallback((id: string, change: Partial<Notification>) => {
    setData((d) => d && { ...d, notifications: d.notifications.map((n) => (n.id === id ? { ...n, ...change } : n)) })
  }, [])
  const remove = useCallback((ids: string[]) => {
    const gone = new Set(ids)
    setData((d) => d && { ...d, notifications: d.notifications.filter((n) => !gone.has(n.id)) })
  }, [])
  const act = useCallback(
    async (ids: string[], action: NotificationAction) => {
      if (action === 'read') ids.forEach((id) => patch(id, { unread: false }))
      else {
        ids.forEach((id) => pending.current.add(id))
        remove(ids)
      }
      try {
        const result = await post<{ done: string[]; failed: Record<string, string> }>('/api/notifications/actions', { ids, action })
        const failed = Object.values(result.failed)
        if (failed.length) throw new Error(`${failed.length} failed: ${failed[0]}`)
      } finally {
        ids.forEach((id) => pending.current.delete(id))
        // Brings back whatever GitHub refused.
        if (action !== 'read') void load()
      }
    },
    [patch, remove, load],
  )
  const sync = useCallback(async () => {
    const sync = await post<NotificationsResponse['sync']>('/api/notifications/sync', {})
    setData((d) => d && { ...d, sync })
  }, [])
  return { data, error, setError, load, patch, act, sync }
}

function useSavedFilters() {
  const [filters, setFilters] = useState<{ name: string; q: string }[]>([])
  useEffect(() => {
    fetch('/api/inbox-filters')
      .then((r) => (r.ok ? r.json() : []))
      .then(setFilters, () => {})
  }, [])
  const save = async (next: { name: string; q: string }[]) => setFilters(await post('/api/inbox-filters', next))
  return [filters, save] as const
}

function Sidebar({ all, q }: { all: Notification[]; q: string }) {
  const [saved, save] = useSavedFilters()
  const [name, setName] = useState('')
  const repos = useMemo(() => countRepos(all).slice(0, MAX_REPOS), [all])
  const link = (query: string, label: ReactNode, count: number) => (
    <button type="button" className="link" aria-current={q === query ? 'page' : undefined} onClick={() => setParams({ q: query })}>
      <span>{label}</span> <span className="count">{count}</span>
    </button>
  )
  return (
    <aside className="inbox-filters">
      <label>
        Search
        <input type="search" placeholder="reason:mention org:Euro-Office -is:bot" value={q} onChange={(e) => setParams({ q: e.target.value }, true)} />
      </label>
      <ul className="views">
        {REASON_FILTERS.map(([query, label]) => (
          <li key={query}>{link(query, label, query ? all.filter((n) => matchesQuery(n, query)).length : all.length)}</li>
        ))}
      </ul>
      <h3>Filters</h3>
      <ul className="views">
        {saved.map((f) => (
          <li key={f.name} className="row">
            {link(f.q, f.name, all.filter((n) => matchesQuery(n, f.q)).length)}
            <button type="button" className="icon-button" aria-label={`Delete filter ${f.name}`} onClick={() => save(saved.filter((s) => s !== f))}>
              <XIcon />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim() && q.trim()) void save([...saved.filter((s) => s.name !== name.trim()), { name: name.trim(), q }]).then(() => setName(''))
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name for this search" aria-label="Filter name" />
        <button type="submit" disabled={!name.trim() || !q.trim()}>
          Save
        </button>
      </form>
      <h3>Repositories</h3>
      <ul className="views">
        {repos.map(([repo, count]) => (
          <li key={repo}>{link(setTerm(q, 'repo', repo.toLowerCase()), repo, count)}</li>
        ))}
      </ul>
    </aside>
  )
}

function ConfirmButton({ label, confirm, onConfirm, disabled }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false)
  if (!asking)
    return (
      <button type="button" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    )
  return (
    <span className="row">
      <button type="button" className="danger" onClick={() => (setAsking(false), onConfirm())}>
        {confirm}
      </button>
      <button type="button" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  )
}

function BriefBadge({ n }: { n: Notification }) {
  if (n.briefStatus === 'running') return <SyncIcon className="spin muted" aria-label="Summarizing" />
  if (!isFresh(n)) return <span />
  return <span className={`chip action-${n.brief!.action}`}>{ACTION_LABELS[n.brief!.action]}</span>
}

function Row({ n, selected, onOpen }: { n: Notification; selected: boolean; onOpen: () => void }) {
  return (
    <li className={n.unread ? 'inbox-row unread' : 'inbox-row'} aria-selected={selected} data-id={n.id}>
      <button type="button" className="inbox-open" onClick={onOpen}>
        <span className="dot">{n.unread && <DotFillIcon aria-label="Unread" />}</span>
        <span className="type">{n.item ? <StateIcon item={n.item} /> : <BellIcon aria-label={n.subjectType} />}</span>
        <span className="inbox-main">
          <span className="muted">{ref(n)}</span>
          <span className="title">{n.title}</span>
          {isFresh(n) && <span className="muted summary">{n.brief!.summary}</span>}
        </span>
        <span className="chip reason">{REASON_LABELS[n.reason] ?? n.reason}</span>
        <BriefBadge n={n} />
        <span className="muted time">
          <Time iso={n.updatedAt} />
        </span>
      </button>
    </li>
  )
}

function Triage({
  n,
  position,
  total,
  onMove,
  onAct,
  onBack,
  onBrief,
  onReplied,
}: {
  n: Notification
  position: number
  total: number
  onMove: (step: number) => void
  onAct: (action: NotificationAction) => void
  onBack: () => void
  onBrief: (fresh: boolean) => void
  onReplied: () => void
}) {
  const brief = isFresh(n) ? n.brief : null
  const [draft, setDraft] = useState(brief?.draft ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error?: string; ok?: string } | null>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setDraft(brief?.draft ?? ''), [brief?.draft])
  useEffect(() => setMessage(null), [n.id])

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    setMessage(null)
    try {
      await fn()
      setMessage({ ok: label })
    } catch (e) {
      setMessage({ error: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const itemAction = (action: unknown) => post<ItemDetails>(`/api/items/${encodeURIComponent(n.item!.id)}/actions`, action)
  const react = (content: Reaction) => brief?.comment && n.item && run(`Reacted ${REACTION_EMOJI.find(([r]) => r === content)?.[1]}`, () => itemAction({ type: 'react', subjectId: brief.comment!.id, content }))
  const sendReply = () => draft.trim() && n.item && run('Reply posted', async () => (await itemAction({ type: 'comment', body: draft.trim() }), onReplied()))
  const onDraftKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendReply()
    if (e.key === 'Escape') (e.currentTarget as HTMLElement).blur()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], :popover-open')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return
      const reaction = REACTION_EMOJI[Number(e.key) - 1]
      const handlers: Record<string, () => void> = {
        Escape: onBack,
        j: () => onMove(1),
        k: () => onMove(-1),
        e: () => onAct('done'),
        m: () => onAct('mute'),
        g: () => onBrief(true),
        d: () => draftRef.current?.focus(),
      }
      const handler = handlers[e.key] ?? (reaction ? () => react(reaction[0]) : null)
      if (handler) {
        e.preventDefault()
        return handler()
      }
      const shortcut = document.querySelector<HTMLElement>(`aside.details [data-shortcut="${CSS.escape(e.key)}"]`)
      if (shortcut) {
        e.preventDefault()
        shortcut.focus()
        shortcut.click()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  return (
    <section className="triage" aria-label="Notification">
      <div className="row triage-nav">
        <button type="button" onClick={onBack} title="Back to the inbox (Esc)">
          <ArrowLeftIcon /> Inbox
        </button>
        <span className="muted">
          {position} of {total}
        </span>
        <button type="button" className="icon-button" onClick={() => onMove(-1)} aria-label="Previous (k)" title="Previous (k)">
          <ChevronUpIcon />
        </button>
        <button type="button" className="icon-button" onClick={() => onMove(1)} aria-label="Next (j)" title="Next (j)">
          <ChevronDownIcon />
        </button>
      </div>
      <header className="triage-head">
        <p className="triage-meta">
          <span className="chip reason">{REASON_LABELS[n.reason] ?? n.reason}</span>
          <span>{ref(n)}</span>
          <span>
            updated <Time iso={n.updatedAt} />
          </span>
          {n.lastReadAt && (
            <span>
              last read <Time iso={n.lastReadAt} />
            </span>
          )}
        </p>
        <h2>
          <a href={n.url} target="_blank" rel="noreferrer">
            {n.title}
          </a>
        </h2>
      </header>
      <div className="brief" aria-live="polite">
        <div className="row brief-head">
          <SparkleFillIcon /> <strong>AI summary</strong>
          <button type="button" className="link" onClick={() => onBrief(true)} disabled={n.briefStatus === 'running'} title="Regenerate (g)">
            Regenerate
          </button>
        </div>
        {brief ? (
          <>
            <section className="brief-section">
              <h3>Summary</h3>
              <p>{brief.summary}</p>
            </section>
            <section className="brief-section">
              <h3>What's new</h3>
              <p>{brief.whatChanged}</p>
            </section>
            <section className="brief-suggestion">
              <span className={`chip action-${brief.action}`}>Suggested: {ACTION_LABELS[brief.action]}</span>
              <p>{brief.why}</p>
            </section>
          </>
        ) : n.briefStatus === 'failed' ? (
          <p className="error">{n.briefError}</p>
        ) : (
          <p className="muted">
            <SyncIcon className="spin" /> Summarizing…
          </p>
        )}
        {brief?.comment && n.item && (
          <div className="row brief-react">
            <span className="muted">
              React to{' '}
              <a href={brief.comment.url} target="_blank" rel="noreferrer">
                @{brief.comment.author ?? 'ghost'}'s comment
              </a>
              :
            </span>
            {REACTION_EMOJI.map(([content, emoji], i) => (
              <button
                key={content}
                type="button"
                className={brief.reaction === content ? 'primary' : undefined}
                disabled={busy}
                onClick={() => react(content)}
                title={`${content.toLowerCase().replace('_', ' ')} (${i + 1})`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {brief?.draft !== null && brief?.draft !== undefined && n.item && (
          <div className="draft">
            <label>
              <span>
                Drafted reply <span className="muted hint">d to edit, ⌘Enter to post</span>
              </span>
              <textarea ref={draftRef} rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onDraftKey} />
            </label>
            <button type="button" className="primary" disabled={busy || !draft.trim()} onClick={sendReply}>
              Post reply
            </button>
          </div>
        )}
        {brief?.action === 'review' && n.item?.type === 'pr' && (
          <button type="button" disabled={busy} onClick={() => run('AI review started, see the AI review tab', () => startAiReview(n.item!.id))}>
            Start AI review
          </button>
        )}
      </div>
      <div className="row triage-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => onAct('done')} title="Done (e)">
          <CheckIcon /> Done <kbd>e</kbd>
        </button>
        <button type="button" disabled={busy} onClick={() => onAct('mute')} title="Unsubscribe and mark done (m)">
          <MuteIcon /> Mute <kbd>m</kbd>
        </button>
        {busy && <span className="muted">Working…</span>}
        {message?.ok && <span className="state-open">{message.ok}</span>}
        {message?.error && (
          <span className="error" role="alert">
            {message.error}
          </span>
        )}
      </div>
      <p className="muted shortcut-line">
        <kbd>j</kbd>/<kbd>k</kbd> next/previous · <kbd>1</kbd>-<kbd>5</kbd> react · <kbd>g</kbd> regenerate · <kbd>o</kbd> open · <kbd>c</kbd> comment · <kbd>r</kbd> review · <kbd>Esc</kbd> inbox
      </p>
    </section>
  )
}

export function Inbox({ search, header }: { search: string; header: (children: ReactNode) => ReactNode }) {
  const params = new URLSearchParams(search)
  const q = params.get('q') ?? ''
  const current = params.get('n') ?? ''
  const { data, error, setError, patch, act, sync, load } = useNotifications()
  const all = data?.notifications ?? []
  const filtered = useMemo(() => all.filter((n) => matchesQuery(n, q)), [all, q])
  const [cursor, setCursor] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [detailsKey, setDetailsKey] = useState(0)
  const open = useCallback((id: string) => setParams({ n: id }), [])
  const selected = all.find((n) => n.id === current) ?? null
  const position = filtered.findIndex((n) => n.id === current)

  const brief = useCallback(
    (id: string, fresh = false) => {
      patch(id, { briefStatus: 'running' })
      post<Notification>(`/api/notifications/${id}/brief`, { fresh }).then(
        (n) => patch(id, n),
        (e) => patch(id, { briefStatus: 'failed', briefError: (e as Error).message }),
      )
    },
    [patch],
  )

  // Summarize the open notification now and the next few in the background, so moving on doesn't wait.
  useEffect(() => {
    if (!selected) return
    if (!isFresh(selected) && !selected.briefStatus) brief(selected.id)
    const upcoming = filtered.slice(position + 1, position + 1 + PREFETCH).filter((n) => !isFresh(n) && !n.briefStatus)
    if (upcoming.length) post('/api/notifications/briefs', { ids: upcoming.map((n) => n.id) }).then(load, () => {})
  }, [selected?.id, selected?.updatedAt])

  const move = (step: number) => {
    const next = filtered[Math.max(0, Math.min(filtered.length - 1, position + step))]
    if (next) setParams({ n: next.id }, true)
  }
  const actOnCurrent = (action: NotificationAction) => {
    const next = nextAfter(filtered, current)
    setParams({ n: next ?? '' }, true)
    act([current], action).catch((e) => setActionError(`${action === 'mute' ? 'Mute' : 'Done'} failed: ${(e as Error).message}`))
  }
  const bulk = (ids: string[], action: NotificationAction) => act(ids, action).catch((e) => setActionError((e as Error).message))
  const unsummarized = filtered.filter((n) => !isFresh(n) && n.briefStatus !== 'running').slice(0, MAX_SUMMARIZE)
  const trivial = filtered.filter((n) => isFresh(n) && n.brief!.action === 'ack')

  useEffect(() => {
    if (selected) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], :popover-open')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return
      const index = filtered.findIndex((n) => n.id === cursor)
      const step = { j: 1, k: -1 }[e.key]
      if (step) {
        const next = filtered[index < 0 ? 0 : Math.max(0, Math.min(filtered.length - 1, index + step))]
        if (!next) return
        setCursor(next.id)
        document.querySelector(`.inbox-row[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
      } else if (e.key === 'Enter' && filtered.length) open(index < 0 ? filtered[0].id : cursor)
      else if ((e.key === 'e' || e.key === 'm') && index >= 0) {
        setCursor(nextAfter(filtered, cursor) ?? '')
        void bulk([cursor], e.key === 'e' ? 'done' : 'mute')
      } else if (e.key === '?') setHelpOpen(true)
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const controls = (
    <>
      <output>
        {filtered.length} of {all.length} notifications
      </output>
      {data?.sync.error && <span className="error">{data.sync.error}</span>}
      <button type="button" onClick={() => sync().catch((e) => setError((e as Error).message))} disabled={!data || data.sync.running} title="Fetch notifications now">
        <SyncIcon className={data?.sync.running ? 'spin' : undefined} /> Notifications
      </button>
    </>
  )

  return (
    <div className={['layout', selected && 'filters-hidden', selected?.item && 'with-details'].filter(Boolean).join(' ')}>
      {header(controls)}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {actionError && (
        <p className="error action-error" role="alert">
          {actionError}
          <button type="button" className="icon-button" onClick={() => setActionError(null)} aria-label="Dismiss">
            <XIcon />
          </button>
        </p>
      )}
      {!selected && <Sidebar all={all} q={q} />}
      <main className="inbox">
        {selected ? (
          <Triage
            key={selected.id}
            n={selected}
            position={position + 1}
            total={filtered.length}
            onMove={move}
            onAct={actOnCurrent}
            onBack={() => setParams({ n: '' })}
            onBrief={(fresh) => brief(selected.id, fresh)}
            onReplied={() => setDetailsKey((k) => k + 1)}
          />
        ) : (
          <>
            <div className="row inbox-toolbar">
              <div className="dtabs small" role="tablist" aria-label="Read state">
                <button type="button" role="tab" aria-selected={!hasTerm(q, 'is', 'unread')} onClick={() => setParams({ q: q.replace(/(^|\s)is:unread(?=\s|$)/g, '').trim() })}>
                  All
                </button>
                <button type="button" role="tab" aria-selected={hasTerm(q, 'is', 'unread')} onClick={() => setParams({ q: hasTerm(q, 'is', 'unread') ? q : `${q} is:unread`.trim() })}>
                  Unread
                </button>
              </div>
              <button type="button" className="primary" disabled={!filtered.length} onClick={() => open(cursor || filtered[0].id)} title="Go through them one by one (Enter)">
                Start triage
              </button>
              <button
                type="button"
                disabled={!unsummarized.length}
                onClick={() => post('/api/notifications/briefs', { ids: unsummarized.map((n) => n.id) }).then(load, (e) => setError((e as Error).message))}
                title={`AI summaries for up to ${MAX_SUMMARIZE} notifications in this list`}
              >
                <SparkleFillIcon /> Summarize {unsummarized.length}
              </button>
              {trivial.length > 0 && (
                <ConfirmButton label={`Done ${trivial.length} with nothing to do`} confirm={`Mark ${Math.min(trivial.length, MAX_BULK)} done`} onConfirm={() => bulk(trivial.slice(0, MAX_BULK).map((n) => n.id), 'done')} />
              )}
              {filtered.length > 0 && (
                <ConfirmButton
                  label={`Done ${filtered.length > MAX_BULK ? `first ${MAX_BULK}` : `all ${filtered.length}`}`}
                  confirm={`Mark ${Math.min(filtered.length, MAX_BULK)} done on GitHub`}
                  onConfirm={() => bulk(filtered.slice(0, MAX_BULK).map((n) => n.id), 'done')}
                />
              )}
            </div>
            {/* ponytail: plain list, fine for ~1000 notifications, virtualize like the items table if inboxes grow past that */}
            <ul className="inbox-list">
              {filtered.map((n) => (
                <Row key={n.id} n={n} selected={n.id === cursor} onOpen={() => open(n.id)} />
              ))}
            </ul>
            {data && !filtered.length && <p className="empty">{all.length ? 'No notifications match.' : 'Inbox zero.'}</p>}
            {!data && !error && <p className="empty">Loading notifications…</p>}
          </>
        )}
      </main>
      {selected?.item && (
        <Details
          key={`${selected.item.id}:${detailsKey}`}
          id={selected.item.id}
          listItem={selected.item}
          onItem={(item: Item) => patch(selected.id, { item })}
          onClose={() => setParams({ n: '' })}
          onHelp={() => setHelpOpen(true)}
        />
      )}
      {helpOpen && <ShortcutsDialog onClose={() => setHelpOpen(false)} />}
    </div>
  )
}
