import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commentTarget, parsePatch } from './diff.ts'

const patch = ['@@ -10,3 +10,4 @@ function a() {', ' keep', '-old', '+new', '+added', ' tail', '\\ No newline at end of file', '@@ -40 +41 @@', '-x', '+y'].join('\n')

test('parsePatch numbers old and new lines per hunk', () => {
  const [first, second] = parsePatch(patch)
  assert.equal(first.header, '@@ -10,3 +10,4 @@ function a() {')
  assert.deepEqual(
    first.lines.map((l) => [l.kind, l.oldLine, l.newLine, l.text]),
    [
      ['ctx', 10, 10, 'keep'],
      ['del', 11, null, 'old'],
      ['add', null, 11, 'new'],
      ['add', null, 12, 'added'],
      ['ctx', 12, 13, 'tail'],
      ['meta', null, null, '\\ No newline at end of file'],
    ],
  )
  assert.deepEqual(
    second.lines.map((l) => [l.kind, l.oldLine, l.newLine]),
    [
      ['del', 40, null],
      ['add', null, 41],
    ],
  )
})

test('commentTarget uses the old side for removed lines and skips meta lines', () => {
  const [hunk] = parsePatch(patch)
  assert.deepEqual(commentTarget(hunk.lines[1]), { line: 11, side: 'LEFT' })
  assert.deepEqual(commentTarget(hunk.lines[2]), { line: 11, side: 'RIGHT' })
  assert.deepEqual(commentTarget(hunk.lines[0]), { line: 10, side: 'RIGHT' })
  assert.equal(commentTarget(hunk.lines[5]), null)
})

test('parsePatch ignores an empty patch', () => assert.deepEqual(parsePatch(''), []))
