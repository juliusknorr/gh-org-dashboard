import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlightLine, languageFor } from './highlight.ts'

test('languageFor maps extensions and well-known file names', () => {
  assert.equal(languageFor('lib/DAV/LockBackend.php'), 'php')
  assert.equal(languageFor('src/App.tsx'), 'typescript')
  assert.equal(languageFor('core/Dockerfile'), 'dockerfile')
  assert.equal(languageFor('CMakeLists.txt'), 'cmake')
  assert.equal(languageFor('README'), null)
})

test('highlightLine escapes html with and without a language', () => {
  assert.equal(highlightLine('<b>&', null), '&lt;b&gt;&amp;')
  assert.ok(!highlightLine('const a = "<img src=x>"', 'javascript').includes('<img'))
})
