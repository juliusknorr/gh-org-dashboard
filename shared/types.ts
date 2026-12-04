export type ItemType = 'issue' | 'pr' | 'advisory'
export type ItemState = 'open' | 'closed' | 'merged'
export type ReviewDecision = 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null
export type CiState = 'SUCCESS' | 'FAILURE' | 'PENDING' | 'ERROR' | 'EXPECTED' | null

export interface Item {
  id: string
  type: ItemType
  repo: string
  number: number
  title: string
  url: string
  state: ItemState
  draft: boolean
  author: string | null
  member: boolean
  bot: boolean
  assignees: string[]
  labels: { name: string; color: string }[]
  milestone: string | null
  reviewRequests: string[]
  reviewDecision: ReviewDecision
  ci: CiState
  comments: number
  createdAt: string
  updatedAt: string
  closedAt: string | null
  firstReviewAt: string | null
  triagedAt: string | null
  triagedBy: string | null
  linkedPr?: string | null
  readAt?: string | null
  aiReview?: AiReview['status']
}

export interface SyncStatus {
  running: boolean
  lastSyncAt: string | null
  error: string | null
}

export const TERMINALS = ['iterm', 'cmux'] as const
export const AGENTS = ['claude', 'custom'] as const

export interface Settings {
  terminal: (typeof TERMINALS)[number]
  agent: (typeof AGENTS)[number]
  agentCommand: string
  reposDir: string
  superproject: string
  reviewPrompt: string
  reviewCommand: string
}

export interface Preset {
  sources: string[]
  core: string[]
}

export interface Activity {
  reviewed: number
  commented: number
  reviews: { url: string; at: string }[]
}

export interface ItemsResponse {
  presets: Record<string, string[]>
  core: Record<string, string[]>
  teams: Record<string, Record<string, string[]>>
  settings: Settings
  items: Item[]
  sync: SyncStatus
  viewer: string | null
}

export interface SavedView {
  name: string
  search: string
  preset: string | null
}

export interface LaunchRequest {
  id: string
  prompt: string
  worktree: boolean
  remoteControl: boolean
  dryRun?: boolean
  dir?: string
}

export interface AiReviewTurn {
  kind: 'review' | 'rerun' | 'question'
  prompt: string
  result: string
  headSha: string
  at: string
}

export interface AiReview {
  status: 'running' | 'done' | 'failed'
  headSha: string
  sessionId: string | null
  worktree: string
  turns: AiReviewTurn[]
  pending: AiReviewTurn['kind'] | null
  error: string | null
}

export interface AiReviewSummary {
  id: string
  item: Item | null
  status: AiReview['status']
  pending: AiReview['pending']
  turns: number
  lastAt: string | null
  worktree: boolean
  error: string | null
}

export interface AiReviewRequest {
  question?: string
  fresh?: boolean
  dir?: string
}

export interface CheckoutOptions {
  dirs: string[]
  selected: string | null
}

export interface LaunchResponse {
  command: string
  dir: string
  launched: boolean
}

export type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE'

export interface Comment {
  id: string
  author: string | null
  createdAt: string
  bodyHTML: string
  url: string
}

export interface Review {
  author: string | null
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING'
  submittedAt: string | null
}

export interface Check {
  name: string
  conclusion: string | null
  url: string | null
}

export interface PrDetails {
  headOid: string
  headRef: string
  baseRef: string
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  mergeStateStatus: 'BEHIND' | 'BLOCKED' | 'CLEAN' | 'DIRTY' | 'DRAFT' | 'HAS_HOOKS' | 'UNKNOWN' | 'UNSTABLE'
  checks: Check[]
  reviews: Review[]
  mergeMethods: MergeMethod[]
  defaultMergeMethod: MergeMethod
  viewerCanMergeAsAdmin: boolean
  autoMergeAllowed: boolean
  autoMerge: { enabledBy: string | null; method: MergeMethod } | null
  additions: number
  deletions: number
  changedFiles: number
}

export interface ItemDetails {
  item: Item
  bodyHTML: string
  comments: Comment[]
  totalComments: number
  viewerCanClose: boolean
  viewer: string | null
  pr: PrDetails | null
}

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'

export interface ReviewLineComment {
  path: string
  line: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

export interface PrFile {
  path: string
  previousPath: string | null
  status: string
  additions: number
  deletions: number
  patch: string | null
}

export interface ReviewThread {
  path: string
  line: number | null
  side: 'LEFT' | 'RIGHT'
  resolved: boolean
  outdated: boolean
  comments: Comment[]
}

export interface PrFiles {
  headOid: string
  files: PrFile[]
  threads: ReviewThread[]
  truncated: boolean
}

export type ItemAction =
  | { type: 'comment'; body: string }
  | { type: 'close'; reason: 'COMPLETED' | 'NOT_PLANNED'; comment?: string }
  | { type: 'duplicate'; of: string; comment?: string }
  | { type: 'merge'; method: MergeMethod; expectedHeadOid: string; force: boolean }
  | { type: 'auto-merge'; method: MergeMethod | null; expectedHeadOid: string }
  | { type: 'labels'; add: string[]; remove: string[] }
  | { type: 'assignees'; add: string[]; remove: string[] }
  | { type: 'reviewers'; add: string[]; remove: string[] }
  | { type: 'review'; event: ReviewEvent; expectedHeadOid: string; comment?: string; comments?: ReviewLineComment[] }
  | { type: 'react'; subjectId: string; content: Reaction }

export const REACTIONS = ['THUMBS_UP', 'HOORAY', 'HEART', 'ROCKET', 'EYES'] as const
export type Reaction = (typeof REACTIONS)[number]

export const BRIEF_ACTIONS = ['ack', 'react', 'reply', 'review', 'fix', 'follow-up', 'mute'] as const
export type BriefAction = (typeof BRIEF_ACTIONS)[number]

export interface NotificationBrief {
  updatedAt: string
  summary: string
  whatChanged: string
  action: BriefAction
  why: string
  reaction: Reaction | null
  comment: { id: string; author: string | null; url: string } | null
  draft: string | null
}

export interface Notification {
  id: string
  reason: string
  unread: boolean
  updatedAt: string
  lastReadAt: string | null
  doneAt: string | null
  repo: string
  subjectType: string
  title: string
  url: string
  number: number | null
  item: Item | null
  itemFetchedAt: string | null
  brief: NotificationBrief | null
  briefStatus?: 'running' | 'failed' | null
  briefError?: string | null
}

export const NOTIFICATION_ACTIONS = ['done', 'read', 'mute'] as const
export type NotificationAction = (typeof NOTIFICATION_ACTIONS)[number]

export interface NotificationsResponse {
  notifications: Notification[]
  viewer: string | null
  sync: SyncStatus
}

export interface RepoOptions {
  labels: { name: string; color: string; description: string | null }[]
  assignees: string[]
  teams: string[]
}
