import { Fragment, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { ChevronDownIcon, ChevronRightIcon, CodeReviewIcon, CommentIcon, TrashIcon } from '@primer/octicons-react'
import type { Item, PrFile, PrFiles, ReviewLineComment, ReviewThread } from '../../shared/types.ts'
import { commentTarget, parsePatch, type DiffLine } from '../../shared/diff.ts'
import { HtmlFrame } from './HtmlFrame.tsx'
import { Time } from './format.tsx'
import { highlightLine, languageFor } from './highlight.ts'

const LARGE_DIFF_LINES = 400
const NO_HIGHLIGHT_LINES = 3000
const GENERATED = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|Gemfile\.lock|go\.sum)$|\.min\.(js|css)$|\.snap$|\.map$/

type Target = { path: string; line: number; side: 'LEFT' | 'RIGHT' }
const keyOf = (t: Target) => `${t.path}\n${t.side}\n${t.line}`

function useViewed(id: string, headOid: string | undefined) {
  const storageKey = `viewed:${id}:${headOid}`
  const [viewed, setViewed] = useState<Set<string>>(new Set())
  useEffect(() => {
    try {
      setViewed(new Set(JSON.parse(localStorage.getItem(storageKey) ?? '[]')))
    } catch {
      setViewed(new Set())
    }
  }, [storageKey])
  const toggle = (path: string) =>
    setViewed((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) next.add(path)
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]))
      } catch {}
      return next
    })
  return [viewed, toggle] as const
}

function Thread({ thread }: { thread: Pick<ReviewThread, 'comments' | 'resolved' | 'outdated'> }) {
  return (
    <div className={thread.resolved ? 'diff-thread resolved' : 'diff-thread'}>
      {thread.comments.map((c) => (
        <article key={c.url} className="comment">
          <div className="comment-head">
            <strong>{c.author ?? 'ghost'}</strong>{' '}
            <a href={c.url} target="_blank" rel="noreferrer">
              <Time iso={c.createdAt} />
            </a>
            {thread.resolved && <span className="muted"> · resolved</span>}
            {thread.outdated && <span className="muted"> · outdated</span>}
          </div>
          <HtmlFrame title={`Review comment by ${c.author ?? 'ghost'}`} html={c.bodyHTML} />
        </article>
      ))}
    </div>
  )
}

function Composer({ onAdd, onCancel }: { onAdd: (body: string) => void; onCancel: () => void }) {
  const [body, setBody] = useState('')
  const add = () => body.trim() && onAdd(body.trim())
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add()
    if (e.key === 'Escape') (e.stopPropagation(), onCancel())
  }
  return (
    <div className="diff-composer">
      <textarea rows={3} autoFocus value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onKey} placeholder="Leave a comment on this line (⌘Enter to add)" aria-label="Line comment" />
      <div className="row">
        <button type="button" className="primary" disabled={!body.trim()} onClick={add}>
          Add to review
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function FileDiff({
  file,
  threads,
  pending,
  composing,
  setComposing,
  onAdd,
  onRemove,
  viewed,
  onToggleViewed,
  item,
}: {
  file: PrFile
  threads: Map<string, ReviewThread[]>
  pending: ReviewLineComment[]
  composing: string | null
  setComposing: (key: string | null) => void
  onAdd: (c: ReviewLineComment) => void
  onRemove: (c: ReviewLineComment) => void
  viewed: boolean
  onToggleViewed: () => void
  item: Item
}) {
  const hunks = useMemo(() => (file.patch ? parsePatch(file.patch) : []), [file.patch])
  const lineCount = hunks.reduce((n, h) => n + h.lines.length, 0)
  const [open, setOpen] = useState(!viewed && !GENERATED.test(file.path) && lineCount <= LARGE_DIFF_LINES)
  useEffect(() => {
    if (viewed) setOpen(false)
  }, [viewed])
  const language = lineCount <= NO_HIGHLIGHT_LINES ? languageFor(file.path) : null
  const outdated = [...threads.values()].flat().filter((t) => t.path === file.path && (t.line === null || t.outdated))

  const extras = (line: DiffLine) => {
    const target = commentTarget(line)
    if (!target) return null
    const key = keyOf({ path: file.path, ...target })
    const lineThreads = (threads.get(key) ?? []).filter((t) => !t.outdated)
    const linePending = pending.filter((c) => keyOf(c) === key)
    if (!lineThreads.length && !linePending.length && composing !== key) return null
    return (
      <tr className="diff-extras">
        <td colSpan={3}>
          {lineThreads.map((t, i) => (
            <Thread key={i} thread={t} />
          ))}
          {linePending.map((c, i) => (
            <div key={i} className="diff-pending">
              <span className="chip">Pending</span>
              <p>{c.body}</p>
              <button type="button" className="icon-button" onClick={() => onRemove(c)} aria-label="Remove pending comment">
                <TrashIcon />
              </button>
            </div>
          ))}
          {composing === key && (
            <Composer
              onAdd={(body) => {
                onAdd({ path: file.path, ...target, body })
                setComposing(null)
              }}
              onCancel={() => setComposing(null)}
            />
          )}
        </td>
      </tr>
    )
  }

  return (
    <section className={`diff-file${viewed ? ' viewed' : ''}`}>
      <header className="diff-file-head">
        <button type="button" className="icon-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Collapse file' : 'Expand file'}>
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </button>
        <span className={`diff-status status-${file.status}`}>{file.status}</span>
        <button type="button" className="link diff-path" onClick={() => setOpen(!open)} title={file.path}>
          {file.previousPath && file.previousPath !== file.path ? `${file.previousPath} → ` : ''}
          {file.path}
        </button>
        <span className="diff-stat">
          <span className="state-open">+{file.additions}</span> <span className="state-closed">−{file.deletions}</span>
        </span>
        <label className="diff-viewed">
          <input type="checkbox" checked={viewed} onChange={onToggleViewed} /> Viewed
        </label>
      </header>
      {open && (
        <div className="diff-body">
          {outdated.length > 0 && (
            <details className="diff-outdated">
              <summary>
                {outdated.length} outdated {outdated.length === 1 ? 'thread' : 'threads'}
              </summary>
              {outdated.map((t, i) => (
                <Thread key={i} thread={t} />
              ))}
            </details>
          )}
          {!file.patch ? (
            <p className="muted diff-note">
              No diff to show (binary, renamed without changes, or too large).{' '}
              <a href={`${item.url}/files`} target="_blank" rel="noreferrer">
                View on GitHub
              </a>
            </p>
          ) : (
            <table className="diff-table">
              <tbody>
                {hunks.map((hunk, h) => (
                  <Fragment key={h}>
                    <tr className="diff-hunk">
                      <td colSpan={3}>{hunk.header}</td>
                    </tr>
                    {hunk.lines.map((line, i) => {
                      const target = commentTarget(line)
                      return (
                        <Fragment key={i}>
                          <tr className={`diff-line ${line.kind}`}>
                            <td className="num">{line.oldLine ?? ''}</td>
                            <td className="num">
                              {target ? (
                                <button type="button" className="num-button" onClick={() => setComposing(keyOf({ path: file.path, ...target }))} title="Comment on this line">
                                  <span>{line.newLine ?? ''}</span>
                                  <CommentIcon className="num-comment" />
                                </button>
                              ) : (
                                ''
                              )}
                            </td>
                            {line.kind === 'meta' ? (
                              <td className="code muted">{line.text}</td>
                            ) : (
                              <td className="code" dangerouslySetInnerHTML={{ __html: highlightLine(line.text, language) || ' ' }} />
                            )}
                          </tr>
                          {extras(line)}
                        </Fragment>
                      )
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  )
}

export function Files({
  item,
  pending,
  setPending,
  onReview,
}: {
  item: Item
  pending: ReviewLineComment[]
  setPending: (update: (prev: ReviewLineComment[]) => ReviewLineComment[]) => void
  onReview: () => void
}) {
  const [data, setData] = useState<PrFiles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [composing, setComposing] = useState<string | null>(null)
  const [viewed, toggleViewed] = useViewed(item.id, data?.headOid)
  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/items/${encodeURIComponent(item.id)}/files`, { signal: abort.signal })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
        setData(json)
      })
      .catch((e) => abort.signal.aborted || setError((e as Error).message))
    return () => abort.abort()
  }, [item.id])
  const threads = useMemo(() => {
    const map = new Map<string, ReviewThread[]>()
    for (const t of data?.threads ?? []) {
      const key = t.line === null ? `${t.path}\noutdated` : keyOf({ path: t.path, line: t.line, side: t.side })
      map.set(key, [...(map.get(key) ?? []), t])
    }
    return map
  }, [data])

  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="muted">Loading files…</p>
  const additions = data.files.reduce((n, f) => n + f.additions, 0)
  const deletions = data.files.reduce((n, f) => n + f.deletions, 0)
  return (
    <div className="files">
      <div className="files-summary">
        <span>
          {data.files.length} {data.files.length === 1 ? 'file' : 'files'} · <span className="state-open">+{additions}</span> <span className="state-closed">−{deletions}</span> ·{' '}
          {viewed.size}/{data.files.length} viewed
        </span>
        {pending.length > 0 && (
          <button type="button" className="primary" onClick={onReview}>
            <CodeReviewIcon /> Submit review with {pending.length} {pending.length === 1 ? 'comment' : 'comments'}
          </button>
        )}
      </div>
      {data.truncated && <p className="warn">GitHub lists at most 3000 files, the rest is only on GitHub.</p>}
      {data.files.map((file) => (
        <FileDiff
          key={file.path}
          file={file}
          item={item}
          threads={threads}
          pending={pending}
          composing={composing}
          setComposing={setComposing}
          onAdd={(c) => setPending((prev) => [...prev, c])}
          onRemove={(c) => setPending((prev) => prev.filter((p) => p !== c))}
          viewed={viewed.has(file.path)}
          onToggleViewed={() => toggleViewed(file.path)}
        />
      ))}
    </div>
  )
}
