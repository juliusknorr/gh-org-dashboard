export type DiffLine = { kind: 'add' | 'del' | 'ctx' | 'meta'; text: string; oldLine: number | null; newLine: number | null }
export type Hunk = { header: string; lines: DiffLine[] }

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

// Parses the per-file patch GitHub returns for a pull request (unified diff hunks without file headers).
export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = []
  let oldLine = 0
  let newLine = 0
  for (const raw of patch.split('\n')) {
    const header = raw.match(HUNK_HEADER)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[2])
      hunks.push({ header: raw, lines: [] })
      continue
    }
    const hunk = hunks.at(-1)
    if (!hunk) continue
    const text = raw.slice(1)
    if (raw.startsWith('+')) hunk.lines.push({ kind: 'add', text, oldLine: null, newLine: newLine++ })
    else if (raw.startsWith('-')) hunk.lines.push({ kind: 'del', text, oldLine: oldLine++, newLine: null })
    else if (raw.startsWith('\\')) hunk.lines.push({ kind: 'meta', text: raw, oldLine: null, newLine: null })
    else hunk.lines.push({ kind: 'ctx', text, oldLine: oldLine++, newLine: newLine++ })
  }
  return hunks
}

// GitHub anchors review comments on the new side for added and context lines, the old side for removed ones.
export const commentTarget = (line: DiffLine): { line: number; side: 'LEFT' | 'RIGHT' } | null =>
  line.kind === 'del' ? { line: line.oldLine!, side: 'LEFT' } : line.newLine !== null ? { line: line.newLine, side: 'RIGHT' } : null
