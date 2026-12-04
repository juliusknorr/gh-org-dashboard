import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type SyntheticEvent } from 'react'
import type { AiReview, AiReviewRequest, AiReviewTurn, Item, ItemAction, ItemDetails, MergeMethod, PrDetails, RepoOptions, Review, ReviewEvent, ReviewLineComment } from '../../shared/types.ts'
import { mergeBlockers, mergeOptions, mergeableOnceApproved, type MergeOption } from '../../shared/merge.ts'
import {
  AlertIcon,
  CheckIcon,
  CheckCircleIcon,
  ClockIcon,
  ChecklistIcon,
  CodeReviewIcon,
  CommentIcon,
  DotFillIcon,
  DuplicateIcon,
  EyeIcon,
  FileDiffIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  IssueClosedIcon,
  MilestoneIcon,
  PeopleIcon,
  PlayIcon,
  QuestionIcon,
  SkipIcon,
  SyncIcon,
  TrashIcon,
  TagIcon,
  TriangleDownIcon,
  XIcon,
  type Icon,
} from '@primer/octicons-react'
import { notifyReviewsChanged } from './AiReviews.tsx'
import { AiReviewIcon } from './icons.tsx'
import { CiIcon, ReviewIcon, StateIcon, Time, itemRef, textColor } from './format.tsx'
import { Picker, type PickerOption } from './Picker.tsx'
import { HtmlFrame } from './HtmlFrame.tsx'
import { Files } from './Files.tsx'

const WIDTH_KEY = 'details-width'
const MIN_WIDTH = 360
const DEFAULT_WIDTH = 480

const repoOptions = new Map<string, Promise<RepoOptions>>()
function loadRepoOptions(repo: string): Promise<RepoOptions> {
  if (!repoOptions.has(repo)) {
    const options = fetch(`/api/repos/${encodeURIComponent(repo)}/options`).then(async (res) => {
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
      return json as RepoOptions
    })
    options.catch(() => repoOptions.delete(repo))
    repoOptions.set(repo, options)
  }
  return repoOptions.get(repo)!
}

const users = (logins: string[]): PickerOption[] => logins.map((value) => ({ value }))

async function api(url: string, init?: RequestInit): Promise<ItemDetails> {
  const res = await fetch(url, init)
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
  return json
}

const typeLabel = (i: Item) => (i.type === 'pr' ? (i.draft ? 'Draft PR' : 'PR') : i.type === 'advisory' ? 'Security advisory' : 'Issue')

const latestReviews = (reviews: Review[]) =>
  [...new Map(reviews.toSorted((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '')).map((r) => [r.author, r])).values()]

const isSubmitKey = (e: KeyboardEvent) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing

const None = () => <span className="muted">None</span>

function storedWidth() {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

function applyWidth(width: number, persist: boolean) {
  const clamped = Math.round(Math.max(MIN_WIDTH, Math.min(width, innerWidth - 400)))
  document.documentElement.style.setProperty('--details-width', `${clamped}px`)
  if (!persist) return
  try {
    localStorage.setItem(WIDTH_KEY, String(clamped))
  } catch {}
}

function ResizeHandle() {
  useEffect(() => applyWidth(storedWidth(), false), [])
  const widthFromPointer = (e: PointerEvent) => innerWidth - e.clientX
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing')
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => e.currentTarget.hasPointerCapture(e.pointerId) && applyWidth(widthFromPointer(e), false)
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    document.body.classList.remove('resizing')
    applyWidth(widthFromPointer(e), true)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: 32, ArrowRight: -32 }[e.key]
    if (!step) return
    e.preventDefault()
    applyWidth(storedWidth() + step, true)
  }
  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize details (arrow keys)"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
      onDoubleClick={() => applyWidth(DEFAULT_WIDTH, true)}
    />
  )
}

const PASSING = ['SUCCESS', 'NEUTRAL', 'SKIPPED']

const REVIEW_VERB: Partial<Record<Review['state'], string>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'commented' }

function PrSummary({ details, onShowChecks }: { details: ItemDetails; onShowChecks: () => void }) {
  const { item, viewer } = details
  const pr = details.pr!
  const passed = pr.checks.filter((c) => PASSING.includes(c.conclusion ?? '')).length
  const reviews = latestReviews(pr.reviews)
    .filter((r) => REVIEW_VERB[r.state])
    .toSorted((a, b) => Number(b.author === viewer) - Number(a.author === viewer))
  const viewerRequested = !!viewer && item.reviewRequests.includes(viewer)
  return (
    <>
      <p className="byline">
        <GitBranchIcon /> <code>{pr.headRef}</code> → <code>{pr.baseRef}</code> · <span className="add">+{pr.additions}</span>{' '}
        <span className="del">−{pr.deletions}</span> · {pr.changedFiles} files ·
        <button type="button" className="link" onClick={onShowChecks}>
          {item.ci ? <CiIcon ci={item.ci} /> : <DotFillIcon />} {pr.checks.length ? `${passed}/${pr.checks.length} checks passed` : 'No checks'}
        </button>
      </p>
      <p className="review-chips">
        {viewerRequested && (
          <span className="chip review-chip mine requested">
            <EyeIcon /> Your review is requested
          </span>
        )}
        {reviews.map((r) => (
          <span key={r.author ?? ''} className={`chip review-chip review-${r.state.toLowerCase()}${r.author === viewer ? ' mine' : ''}`} title={r.submittedAt ?? undefined}>
            <ReviewIcon state={r.state} /> {r.author === viewer ? 'You' : (r.author ?? 'ghost')} {REVIEW_VERB[r.state]}
          </span>
        ))}
        {!reviews.length && !viewerRequested && <span className="muted">No reviews yet</span>}
      </p>
    </>
  )
}
function Checks({ pr }: { pr: PrDetails }) {
  const reviews = latestReviews(pr.reviews)
  return (
    <>
      <section>
        <h3>Reviews</h3>
        {reviews.length ? (
          <ul className="reviews">
            {reviews.map((r) => (
              <li key={r.author ?? ''}>
                <ReviewIcon state={r.state} /> {r.author ?? 'ghost'} {r.submittedAt && <Time iso={r.submittedAt} />}
              </li>
            ))}
          </ul>
        ) : (
          <None />
        )}
      </section>
      <section>
        <h3>Checks</h3>
        {pr.checks.length ? (
          <ul className="checks">
            {pr.checks.map((c, i) => (
              <li key={i}>
                <CiIcon ci={c.conclusion ?? 'PENDING'} />{' '}
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    {c.name}
                  </a>
                ) : (
                  c.name
                )}
              </li>
            ))}
          </ul>
        ) : (
          <None />
        )}
      </section>
      <p className="muted">Mergeable: {pr.mergeable.toLowerCase()}</p>
    </>
  )
}

function Conversation({ details }: { details: ItemDetails }) {
  const { item, comments, totalComments } = details
  return (
    <>
      <article className="comment">
        <div className="comment-head">
          <strong>{item.author ?? 'ghost'}</strong> opened <Time iso={item.createdAt} />
        </div>
        <HtmlFrame title="Description" html={details.bodyHTML} />
      </article>
      {comments.length < totalComments && (
        <p className="muted">
          Showing last {comments.length} of {totalComments} comments
        </p>
      )}
      {comments.map((c) => (
        <article key={c.url} className="comment">
          <div className="comment-head">
            <strong>{c.author ?? 'ghost'}</strong>{' '}
            <a href={c.url} target="_blank" rel="noreferrer">
              <Time iso={c.createdAt} />
            </a>
          </div>
          <HtmlFrame title={`Comment by ${c.author ?? 'ghost'}`} html={c.bodyHTML} />
        </article>
      ))}
    </>
  )
}

async function renderMarkdown(text: string, repo: string): Promise<string> {
  const res = await fetch('/api/markdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, repo }) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
  return json.html
}

function Composer({ repo, value, onChange }: { repo: string; value: string; onChange: (v: string) => void }) {
  const [preview, setPreview] = useState<{ text: string; html?: string; error?: string } | null>(null)
  const showPreview = async () => {
    if (preview?.text === value) return
    setPreview({ text: value })
    try {
      setPreview({ text: value, html: value.trim() ? await renderMarkdown(value, repo) : '<p><em>Nothing to preview</em></p>' })
    } catch (e) {
      setPreview({ text: value, error: (e as Error).message })
    }
  }
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  return (
    <div className="composer">
      <div className="dtabs small" role="tablist" aria-label="Comment">
        <button type="button" role="tab" aria-selected={tab === 'write'} onClick={() => setTab('write')}>
          Write
        </button>
        <button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => (setTab('preview'), showPreview())}>
          Preview
        </button>
      </div>
      {tab === 'write' ? (
        <textarea
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Leave a comment (Markdown)"
          aria-label="Comment"
          data-shortcut="c"
          title="Comment (c)"
          onFocus={() => setTab('write')}
        />
      ) : (
        <div className="composer-preview">
          {preview?.error ? <p className="error">{preview.error}</p> : preview?.html !== undefined ? <HtmlFrame title="Comment preview" html={preview.html} /> : <p className="muted">Rendering…</p>}
        </div>
      )}
    </div>
  )
}

const TURN_LABELS: Record<AiReviewTurn['kind'], string> = { review: 'Review', rerun: 'Rerun', question: 'Answer' }
const shortSha = (sha: string) => sha.slice(0, 7)

function AiTurn({ turn, repo }: { turn: AiReviewTurn; repo: string }) {
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    renderMarkdown(turn.result, repo).then(
      (h) => current && setHtml(h),
      () => current && setHtml(''),
    )
    return () => void (current = false)
  }, [turn.result, repo])
  return (
    <article className="comment">
      <div className="comment-head">
        <strong>{TURN_LABELS[turn.kind]}</strong> of <code>{shortSha(turn.headSha)}</code> <Time iso={turn.at} />
        {turn.kind === 'question' && <blockquote>{turn.prompt}</blockquote>}
      </div>
      {html === null ? <p className="muted">Rendering…</p> : html ? <HtmlFrame title={`AI ${TURN_LABELS[turn.kind]}`} html={html} /> : <pre>{turn.result}</pre>}
    </article>
  )
}

function AiReviewPanel({ item, pr }: { item: Item; pr: PrDetails }) {
  const [review, setReview] = useState<AiReview | null>()
  const [question, setQuestion] = useState('')
  const [dirs, setDirs] = useState<string[]>([])
  const [dir, setDir] = useState('')
  const [error, setError] = useState<string | null>(null)
  const url = `/api/items/${encodeURIComponent(item.id)}/review`
  const running = review?.status === 'running'

  const load = async () => {
    const res = await fetch(url)
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error ?? `${res.status} ${res.statusText}`)
    setReview(json)
  }
  useEffect(() => void load().catch((e) => setError((e as Error).message)), [url])
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => load().catch(() => {}), 3000)
    return () => clearInterval(timer)
  }, [running, url])

  const start = async (body: AiReviewRequest) => {
    setError(null)
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, ...(dir && { dir }) }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (json.dirs) setDirs(json.dirs)
      return setError(json.error ?? `${res.status} ${res.statusText}`)
    }
    setReview(json)
    setDirs([])
    if (body.question) setQuestion('')
    notifyReviewsChanged()
  }

  const prune = async () => {
    setError(null)
    const res = await fetch('/api/reviews/prune', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: item.id }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) return setError(json.error ?? `${res.status} ${res.statusText}`)
    setReview(null)
    notifyReviewsChanged()
  }

  if (review === undefined) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>
  const reviewed = !!review?.turns.length
  const outdated = reviewed && review.headSha !== pr.headOid
  const ask = () => question.trim() && start({ question: question.trim() })
  return (
    <>
      <div className="row">
        {!reviewed ? (
          <button type="button" className="primary" disabled={running || (dirs.length > 0 && !dir)} onClick={() => start({})}>
            <PlayIcon /> Run review
          </button>
        ) : (
          <>
            <button type="button" className={outdated ? 'primary' : undefined} disabled={running} onClick={() => start({})}>
              <SyncIcon /> {outdated ? 'Rerun with new changes' : 'Rerun'}
            </button>
            <button type="button" disabled={running} onClick={() => start({ fresh: true })}>
              <PlayIcon /> Fresh review
            </button>
          </>
        )}
        {review && (
          <button type="button" disabled={running} onClick={prune} title="Delete the review and remove its worktree">
            <TrashIcon /> Prune
          </button>
        )}
        {running && <span className="muted">{review.pending === 'question' ? 'Thinking…' : 'Reviewing in the background…'}</span>}
      </div>
      {dirs.length > 0 && (
        <label>
          Checkout
          <select value={dir} onChange={(e) => setDir(e.target.value)}>
            <option value="" disabled>
              Choose a checkout of {item.repo}
            </option>
            {dirs.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      )}
      {outdated && !running && (
        <p className="warn">
          <AlertIcon /> Reviewed <code>{shortSha(review.headSha)}</code>, the PR is now at <code>{shortSha(pr.headOid)}</code>
        </p>
      )}
      {(error || review?.status === 'failed') && (
        <p className="error" role="alert">
          {error ?? review?.error}
        </p>
      )}
      {!review && !running && <p className="muted">Runs the review prompt from Settings on a separate checkout of the PR head.</p>}
      {review?.turns.map((t, i) => <AiTurn key={`${i}-${t.at}`} turn={t} repo={item.repo} />)}
      {reviewed && (
        <form className="composer" onSubmit={(e) => (e.preventDefault(), ask())}>
          <textarea
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => isSubmitKey(e) && (e.preventDefault(), ask())}
            placeholder="Ask about the review, ⌘Enter to send"
            aria-label="Question about the review"
          />
          <button type="submit" disabled={running || !question.trim()}>
            <CommentIcon /> Ask
          </button>
        </form>
      )}
    </>
  )
}

function ForceMergeDialog({ details, onConfirm, onClose }: { details: ItemDetails; onConfirm: () => void; onClose: () => void }) {
  const ref = `${details.item.repo}#${details.item.number}`
  const [typed, setTyped] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => dialogRef.current?.showModal(), [])
  return (
    <dialog ref={dialogRef} className="launch" onClose={onClose}>
      <form method="dialog" onSubmit={() => typed === ref && onConfirm()}>
        <h2>Force merge {ref}?</h2>
        <p>These conditions are not met:</p>
        <ul>
          {mergeBlockers(details).soft.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <label>
          Type <code>{ref}</code> to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" />
        </label>
        <div className="actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="danger" disabled={typed !== ref}>
            <AlertIcon /> Force merge
          </button>
        </div>
      </form>
    </dialog>
  )
}

function ReviewDialog({
  details,
  method,
  run,
  onClose,
  pending,
  onSubmitted,
}: {
  details: ItemDetails
  method?: MergeMethod
  run: (a: ItemAction) => Promise<void>
  onClose: () => void
  pending: ReviewLineComment[]
  onSubmitted: () => void
}) {
  const [event, setEvent] = useState<ReviewEvent>(pending.length ? 'COMMENT' : 'APPROVE')
  const [comment, setComment] = useState('')
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => dialogRef.current?.showModal(), [])
  const headOid = details.pr!.headOid
  const canMerge = event === 'APPROVE' && !!method && mergeableOnceApproved(details)
  const needsComment = (event === 'REQUEST_CHANGES' || (event === 'COMMENT' && !pending.length)) && !comment.trim()
  const submit = async (merge: boolean) => {
    if (busy || needsComment) return
    setBusy(true)
    setError(null)
    try {
      if (!approved) {
        await run({ type: 'review', event, expectedHeadOid: headOid, comment: comment.trim() || undefined, comments: pending.length ? pending : undefined })
        onSubmitted()
      }
      if (merge) {
        setApproved(true)
        await run({ type: 'merge', method: method!, expectedHeadOid: headOid, force: false })
      }
      dialogRef.current?.close()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <dialog ref={dialogRef} className="launch" onClose={onClose}>
      <form method="dialog" onSubmit={(e) => (e.preventDefault(), submit(canMerge))}>
        <h2>Review {itemRef(details.item)}</h2>
        <fieldset className="presets" disabled={approved}>
          <legend>Verdict</legend>
          <label>
            <input type="radio" name="event" checked={event === 'APPROVE'} onChange={() => setEvent('APPROVE')} /> Approve
          </label>
          <label>
            <input type="radio" name="event" checked={event === 'REQUEST_CHANGES'} onChange={() => setEvent('REQUEST_CHANGES')} /> Request changes
          </label>
          <label>
            <input type="radio" name="event" checked={event === 'COMMENT'} onChange={() => setEvent('COMMENT')} /> Comment
          </label>
        </fieldset>
        {pending.length > 0 && (
          <p className="muted">
            Includes {pending.length} line {pending.length === 1 ? 'comment' : 'comments'} from the Files tab.
          </p>
        )}
        <label>
          Comment
          <textarea
            rows={4}
            value={comment}
            disabled={approved}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => isSubmitKey(e) && (e.preventDefault(), submit(canMerge))}
            placeholder={needsComment ? 'Required, ⌘Enter to submit' : 'Optional, ⌘Enter to submit'}
            autoFocus
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
          {event === 'REQUEST_CHANGES' ? (
            <button type="submit" className="danger" disabled={busy || needsComment}>
              <AlertIcon /> Request changes
            </button>
          ) : event === 'COMMENT' ? (
            <button type="submit" className="primary" disabled={busy || needsComment}>
              <CommentIcon /> Submit comments
            </button>
          ) : canMerge ? (
            <>
              {!approved && (
                <button type="button" disabled={busy} onClick={() => submit(false)}>
                  <CheckIcon /> Approve
                </button>
              )}
              <button type="submit" className="primary" disabled={busy}>
                <GitMergeIcon /> {approved ? 'Retry merge' : 'Approve and merge'}
              </button>
            </>
          ) : (
            <button type="submit" className="primary" disabled={busy}>
              <CheckIcon /> Approve
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}

function MergeStatus({ details, blockers }: { details: ItemDetails; blockers: { hard: string[]; soft: string[] } }) {
  const auto = details.pr?.autoMerge
  if (blockers.hard.length)
    return (
      <p className="merge-status error">
        <AlertIcon /> Can't merge: {blockers.hard.join(' · ')}
      </p>
    )
  if (auto)
    return (
      <p className="merge-status info">
        <ClockIcon /> Auto-merge ({auto.method.toLowerCase()}) enabled by {auto.enabledBy === details.viewer ? 'you' : (auto.enabledBy ?? 'ghost')}, waiting on {blockers.soft.join(' · ').toLowerCase() || 'GitHub'}
      </p>
    )
  if (!blockers.soft.length)
    return (
      <p className="merge-status ok">
        <CheckCircleIcon /> Ready to merge
      </p>
    )
  return (
    <p className="merge-status warn">
      <AlertIcon /> Not ready: {blockers.soft.join(' · ')}
    </p>
  )
}

const MERGE_LABELS: Record<MergeOption, string> = {
  merge: 'Merge',
  'approve-merge': 'Approve and merge',
  'auto-merge': 'Enable auto-merge',
  'approve-auto-merge': 'Approve and auto-merge',
  'disable-auto-merge': 'Disable auto-merge',
  force: 'Force merge…',
}

function MergeButton({ option, primary, disabled, onClick, adminHint }: { option: MergeOption; primary: boolean; disabled: boolean; onClick: () => void; adminHint: boolean }) {
  const force = option === 'force'
  const Icon = force ? AlertIcon : option.includes('auto') ? ClockIcon : option.startsWith('approve') ? CheckIcon : GitMergeIcon
  return (
    <button
      type="button"
      className={force ? 'danger' : primary && option !== 'disable-auto-merge' ? 'primary' : undefined}
      disabled={disabled}
      onClick={onClick}
      title={force && adminHint ? 'You are not an admin here, branch protection may still refuse the merge' : undefined}
    >
      <Icon /> {MERGE_LABELS[option]}
    </button>
  )
}

function Footer({
  details,
  run,
  reviewing,
  setReviewing,
  pending,
  onSubmitted,
}: {
  details: ItemDetails
  run: (a: ItemAction) => Promise<void>
  reviewing: boolean
  setReviewing: (v: boolean) => void
  pending: ReviewLineComment[]
  onSubmitted: () => void
}) {
  const { item, pr } = details
  const [comment, setComment] = useState('')
  const [duplicateOf, setDuplicateOf] = useState('')
  const [method, setMethod] = useState<MergeMethod | undefined>(pr?.defaultMergeMethod)
  const [forcing, setForcing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const menuRef = useRef<HTMLDetailsElement>(null)
  const body = comment.trim()
  const withComment = body ? { comment: body } : {}
  const closeLabel = body ? 'Comment and close' : 'Close'
  const submit = async (...actions: ItemAction[]) => {
    if (menuRef.current) menuRef.current.open = false
    setBusy(true)
    setError(null)
    try {
      for (const action of actions) await run(action)
      if (actions[0].type === 'comment' || actions[0].type === 'close' || actions[0].type === 'duplicate') setComment('')
      setDuplicateOf('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const merge = (force: boolean) => pr && method && submit({ type: 'merge', method, expectedHeadOid: pr.headOid, force })
  const blockers = pr && item.state === 'open' ? mergeBlockers(details) : null
  const options = mergeOptions(details)
  const runOption = (option: MergeOption) => {
    if (!pr || !method) return
    const approve: ItemAction = { type: 'review', event: 'APPROVE', expectedHeadOid: pr.headOid }
    const auto: ItemAction = { type: 'auto-merge', method, expectedHeadOid: pr.headOid }
    if (option === 'merge') return merge(false)
    if (option === 'approve-merge') return submit(approve, { type: 'merge', method, expectedHeadOid: pr.headOid, force: false })
    if (option === 'auto-merge') return submit(auto)
    if (option === 'approve-auto-merge') return submit(approve, auto)
    if (option === 'disable-auto-merge') return submit({ type: 'auto-merge', method: null, expectedHeadOid: pr.headOid })
    setForcing(true)
  }
  const canClose = item.state === 'open' && details.viewerCanClose

  return (
    <footer className="details-foot">
      <Composer repo={item.repo} value={comment} onChange={setComment} />
      <div className="row">
        {canClose && (
          <details className="menu" ref={menuRef}>
            <summary className="button">
              {item.type === 'issue' ? <IssueClosedIcon /> : <GitPullRequestClosedIcon />} {closeLabel} <TriangleDownIcon />
            </summary>
            <div className="menu-body">
              {item.type === 'issue' ? (
                <>
                  <button type="button" disabled={busy} onClick={() => submit({ type: 'close', reason: 'COMPLETED', ...withComment })}>
                    <IssueClosedIcon className="state-merged" /> as completed
                  </button>
                  <button type="button" disabled={busy} onClick={() => submit({ type: 'close', reason: 'NOT_PLANNED', ...withComment })}>
                    <SkipIcon /> as not planned
                  </button>
                  <form className="row" onSubmit={(e) => (e.preventDefault(), submit({ type: 'duplicate', of: duplicateOf.trim(), ...withComment }))}>
                    <input value={duplicateOf} onChange={(e) => setDuplicateOf(e.target.value)} placeholder="#123, repo#123 or URL" aria-label="Duplicate of" />
                    <button type="submit" disabled={busy || !duplicateOf.trim()}>
                      <DuplicateIcon /> as duplicate
                    </button>
                  </form>
                </>
              ) : (
                <button type="button" disabled={busy} onClick={() => submit({ type: 'close', reason: 'COMPLETED', ...withComment })}>
                  <GitPullRequestClosedIcon className="state-closed" /> Close pull request
                </button>
              )}
            </div>
          </details>
        )}
        <span className="spacer" />
        <button type="button" className={pr && item.state === 'open' ? undefined : 'primary'} disabled={busy || !body} onClick={() => submit({ type: 'comment', body })}>
          <CommentIcon /> Comment
        </button>
      </div>
      {pr && blockers && (
        <section className="merge-box" aria-label="Review and merge">
          <div className="row">
            <MergeStatus details={details} blockers={blockers} />
            <span className="spacer" />
            <button type="button" disabled={busy} onClick={() => setReviewing(true)} data-shortcut="r" title="Review (r)">
              <CodeReviewIcon /> Review…
            </button>
          </div>
          {options.length > 0 && (
            <div className="row">
              {options.filter((o) => o !== 'force').map((option, i) => (
                <MergeButton key={option} option={option} primary={i === 0} disabled={busy || !method} onClick={() => runOption(option)} adminHint={!pr.viewerCanMergeAsAdmin} />
              ))}
              {pr.mergeMethods.length > 1 && !options.includes('disable-auto-merge') && (
                <select value={method} onChange={(e) => setMethod(e.target.value as MergeMethod)} aria-label="Merge method">
                  {pr.mergeMethods.map((m) => (
                    <option key={m} value={m}>
                      {m.toLowerCase()}
                    </option>
                  ))}
                </select>
              )}
              <span className="spacer" />
              {options.includes('force') && <MergeButton option="force" primary={false} disabled={busy || !method} onClick={() => runOption('force')} adminHint={!pr.viewerCanMergeAsAdmin} />}
            </div>
          )}
        </section>
      )}
      {busy && <p className="muted">Working…</p>}
      {error && (
        <p className="error" role="alert">
          <AlertIcon /> {error}
        </p>
      )}
      {reviewing && <ReviewDialog details={details} method={method} run={run} onClose={() => setReviewing(false)} pending={pending} onSubmitted={onSubmitted} />}
      {forcing && <ForceMergeDialog details={details} onConfirm={() => merge(true)} onClose={() => setForcing(false)} />}
    </footer>
  )
}

export function Details({ id, aiTab, listItem, onItem, onClose, onHelp }: { id: string; aiTab?: boolean; listItem?: Item; onItem: (item: Item) => void; onClose: () => void; onHelp: () => void }) {
  const [details, setDetails] = useState<ItemDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'conversation' | 'files' | 'checks' | 'ai'>(() => (aiTab || location.hash === '#ai' ? 'ai' : 'conversation'))
  const [expanded, setExpanded] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [pending, setPending] = useState<ReviewLineComment[]>([])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const url = `/api/items/${encodeURIComponent(id)}`

  const loaded = (d: ItemDetails) => {
    setDetails(d)
    setError(null)
    onItem(d.item)
  }

  useEffect(() => headingRef.current?.focus(), [])
  useEffect(() => {
    const abort = new AbortController()
    api(url, { signal: abort.signal }).then(loaded, (e) => abort.signal.aborted || setError((e as Error).message))
    return () => abort.abort()
  }, [url])

  const run = async (action: ItemAction) =>
    loaded(await api(`${url}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) }))

  const item = details?.item ?? listItem
  const pr = details?.pr
  return (
    <aside className={expanded ? 'details expanded' : 'details'} aria-label="Item details" aria-busy={!details}>
      <ResizeHandle />
      <header className="details-head">
        <div className="details-top">
          {item && <StateIcon item={item} />}
          {item && (
            <span className="muted">
              {typeLabel(item)} · {itemRef(item)}
            </span>
          )}
          {item?.type === 'pr' && (
            <button type="button" className="icon-button hint" onClick={() => setExpanded(!expanded)} data-shortcut="x" aria-pressed={expanded} title={expanded ? 'Back to the sidebar (x)' : 'Full width (x)'}>
              {expanded ? <ScreenNormalIcon /> : <ScreenFullIcon />}
            </button>
          )}
          <button type="button" className="icon-button" onClick={onHelp} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
            <QuestionIcon />
          </button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close details" title="Close (Esc)">
            <XIcon />
          </button>
        </div>
        <h2 ref={headingRef} tabIndex={-1}>
          {item ? (
            <a href={item.url} target="_blank" rel="noreferrer" data-shortcut="o" title="Open on GitHub (o)">
              {item.title}
            </a>
          ) : (
            'Loading…'
          )}
        </h2>
        {item && (
          <p className="byline">
            {item.author ?? 'ghost'} opened <Time iso={item.createdAt} /> · updated <Time iso={item.updatedAt} />
            {item.milestone && (
              <>
                {' '}
                · <MilestoneIcon /> {item.milestone}
              </>
            )}
          </p>
        )}
        {details?.pr && <PrSummary details={details} onShowChecks={() => setTab('checks')} />}
        {item?.type === 'advisory' && (
          <p className="row">
            {item.labels.map((l) => (
              <span key={l.name} className="chip" style={{ background: `#${l.color}`, color: textColor(l.color) }}>
                {l.name}
              </span>
            ))}
          </p>
        )}
        {item && item.type !== 'advisory' && (
          <dl className="meta">
            <Picker
              icon={TagIcon}
              label="Labels"
              shortcut="L"
              selected={item.labels.map((l) => l.name)}
              load={async () => (await loadRepoOptions(item.repo)).labels.map((l) => ({ value: l.name, color: l.color, description: l.description }))}
              onApply={(add, remove) => run({ type: 'labels', add, remove })}
            >
              {item.labels.length ? (
                item.labels.map((l) => (
                  <span key={l.name} className="chip" style={{ background: `#${l.color}`, color: textColor(l.color) }}>
                    {l.name}
                  </span>
                ))
              ) : (
                <None />
              )}
            </Picker>
            <Picker
              icon={PeopleIcon}
              label="Assignees"
              shortcut="a"
              selected={item.assignees}
              load={async () => users((await loadRepoOptions(item.repo)).assignees)}
              onApply={(add, remove) => run({ type: 'assignees', add, remove })}
            >
              {item.assignees.join(', ') || <None />}
            </Picker>
            {item.type === 'pr' && (
              <Picker
                icon={EyeIcon}
                label="Reviewers"
                selected={item.reviewRequests}
                load={async () => {
                  const { assignees, teams } = await loadRepoOptions(item.repo)
                  return users([...assignees.filter((a) => a !== item.author), ...teams.map((t) => `team:${t}`)])
                }}
                onApply={(add, remove) => run({ type: 'reviewers', add, remove })}
              >
                {item.reviewRequests.join(', ') || <None />}
              </Picker>
            )}
          </dl>
        )}
      </header>
      {pr && (
        <div className="dtabs" role="tablist" aria-label="Details">
          <button type="button" role="tab" aria-selected={tab === 'conversation'} onClick={() => setTab('conversation')}>
            <CommentIcon /> Conversation <span className="count">{details.totalComments}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')} data-shortcut="f" title="Files changed (f)">
            <FileDiffIcon /> Files <span className="count">{pr.changedFiles}</span>
            {pending.length > 0 && <span className="chip pending-count">{pending.length} pending</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'checks'} onClick={() => setTab('checks')}>
            <ChecklistIcon /> Checks & reviews <span className="count">{pr.checks.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'ai'} onClick={() => setTab('ai')}>
            <AiReviewIcon /> AI review
          </button>
        </div>
      )}
      <div className="details-body" role={pr ? 'tabpanel' : undefined}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!details && !error && <p className="muted">Loading details…</p>}
        {details && (pr && item && tab === 'files' ? <Files item={item} pending={pending} setPending={setPending} onReview={() => setReviewing(true)} /> : pr && tab === 'checks' ? <Checks pr={pr} /> : pr && item && tab === 'ai' ? <AiReviewPanel item={item} pr={pr} /> : <Conversation details={details} />)}
      </div>
      {details && item?.type !== 'advisory' && <Footer details={details} run={run} reviewing={reviewing} setReviewing={setReviewing} pending={pending} onSubmitted={() => setPending([])} />}
    </aside>
  )
}
