import { useEffect, useRef, type SyntheticEvent } from 'react'

const FRAME_CSS = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --bg-alt: #f6f8fa; --accent: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --border: #3d444d; --bg-alt: #151b23; --accent: #4493f8; } }
html { overflow: hidden; }
body { margin: 0; display: flow-root; font: 14px/1.5 system-ui, sans-serif; color: var(--fg); background: transparent; overflow-wrap: anywhere; }
a { color: var(--accent); }
img, video { max-width: 100%; height: auto; }
pre { overflow-x: auto; background: var(--bg-alt); padding: 0.5rem; border-radius: 6px; }
code { font: 12px ui-monospace, monospace; background: var(--bg-alt); padding: 0.1em 0.3em; border-radius: 4px; }
pre code { padding: 0; background: none; }
blockquote { margin: 0; padding-left: 0.75rem; border-left: 3px solid var(--border); color: var(--muted); }
table { border-collapse: collapse; } td, th { border: 1px solid var(--border); padding: 0.2rem 0.4rem; }
details summary { cursor: pointer; }
`

export function HtmlFrame({ html, title }: { html: string; title: string }) {
  const observer = useRef<ResizeObserver>(null)
  useEffect(() => () => observer.current?.disconnect(), [])
  const onLoad = (e: SyntheticEvent<HTMLIFrameElement>) => {
    const frame = e.currentTarget
    const body = frame.contentDocument?.body
    if (!body) return
    observer.current?.disconnect()
    observer.current = new ResizeObserver(() => (frame.style.height = `${Math.ceil(body.getBoundingClientRect().height)}px`))
    observer.current.observe(body)
  }
  return (
    <iframe
      className="html"
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={`<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${html || '<p style="color:var(--muted)"><em>No description provided.</em></p>'}</body></html>`}
      onLoad={onLoad}
    />
  )
}
