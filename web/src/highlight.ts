import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cmake from 'highlight.js/lib/languages/cmake'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import less from 'highlight.js/lib/languages/less'
import makefile from 'highlight.js/lib/languages/makefile'
import markdown from 'highlight.js/lib/languages/markdown'
import objectivec from 'highlight.js/lib/languages/objectivec'
import php from 'highlight.js/lib/languages/php'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import scss from 'highlight.js/lib/languages/scss'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const LANGUAGES = { bash, c, cmake, cpp, csharp, css, dockerfile, go, ini, java, javascript, json, kotlin, less, makefile, markdown, objectivec, php, python, ruby, rust, scss, sql, swift, typescript, xml, yaml }
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language)

const BY_EXTENSION: Record<string, keyof typeof LANGUAGES> = {
  sh: 'bash', bash: 'bash', zsh: 'bash',
  c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', m: 'objectivec', mm: 'objectivec',
  cs: 'csharp', css: 'css', less: 'less', scss: 'scss',
  go: 'go', ini: 'ini', toml: 'ini', cfg: 'ini', conf: 'ini',
  java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift', rs: 'rust', rb: 'ruby', py: 'python', php: 'php',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', md: 'markdown', sql: 'sql', yml: 'yaml', yaml: 'yaml',
  xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml', vue: 'xml', xsd: 'xml', plist: 'xml',
}
const BY_NAME: Record<string, keyof typeof LANGUAGES> = { dockerfile: 'dockerfile', makefile: 'makefile', 'cmakelists.txt': 'cmake' }

export function languageFor(path: string): string | null {
  const name = path.split('/').pop()!.toLowerCase()
  return BY_NAME[name] ?? BY_EXTENSION[name.split('.').pop()!] ?? null
}

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// ponytail: highlights line by line, so constructs spanning lines (block comments, template strings) lose their colour
export const highlightLine = (text: string, language: string | null): string =>
  language ? hljs.highlight(text, { language, ignoreIllegals: true }).value : escapeHtml(text)
