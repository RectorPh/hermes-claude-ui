// Excalidraw for Hermes Desktop.
// - Page "Excalidraw" (sidebar + ⌘K): a list of drawings in a folder you grant, plus a full editor.
// - Transcript directive ::excalidraw{file="name.excalidraw" height="480"}: an editable canvas inline in chat.
// The editor runs in a sandboxed, opaque-origin frame (SandboxedFrame). It loads React and
// @excalidraw/excalidraw from esm.sh and talks to this file with postMessage only.
// All file access goes through ctx.files (one user-granted folder). Edits save back to the file.
// Generated from plugin.src.js + editor.html by build.py. Edit those, not this file.
import {
  host, atom, useValue, useQuery, queryClient, Button, EmptyState, ErrorState, GlyphSpinner, SandboxedFrame,
  ROUTES_AREA, SIDEBAR_NAV_AREA, PALETTE_AREA, TRANSCRIPT_DIRECTIVE_AREA
} from '@hermes/plugin-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'excalidraw'
const ROUTE = '/excalidraw'
const FILE_RE = /\.(excalidraw|excalidraw\.json)$/i
const EDITOR_HTML = "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<style>\n  html, body, #root { height: 100%; margin: 0; }\n  body { overflow: hidden; background: transparent; }\n  #boot { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;\n    font: 13px -apple-system, BlinkMacSystemFont, sans-serif; color: #888; }\n  .excalidraw .App-menu_top .welcome-screen-menu-hint { display: none; }\n</style>\n<link rel=\"stylesheet\" href=\"https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/index.css\">\n<script>\n  window.EXCALIDRAW_ASSET_PATH = \"https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/\";\n  // An opaque-origin frame throws on localStorage access. Give Excalidraw an in-memory store.\n  (function () {\n    function memoryStorage() {\n      var m = new Map();\n      return {\n        getItem: function (k) { return m.has(String(k)) ? m.get(String(k)) : null; },\n        setItem: function (k, v) { m.set(String(k), String(v)); },\n        removeItem: function (k) { m.delete(String(k)); },\n        clear: function () { m.clear(); },\n        key: function (i) { return Array.from(m.keys())[i] || null; },\n        get length() { return m.size; }\n      };\n    }\n    [\"localStorage\", \"sessionStorage\"].forEach(function (name) {\n      try { window[name].getItem(\"__probe\"); }\n      catch (e) { try { Object.defineProperty(window, name, { value: memoryStorage(), configurable: true }); } catch (e2) {} }\n    });\n  })();\n</script>\n<script type=\"importmap\">\n{ \"imports\": {\n  \"react\": \"https://esm.sh/react@19.0.0\",\n  \"react/jsx-runtime\": \"https://esm.sh/react@19.0.0/jsx-runtime\",\n  \"react-dom\": \"https://esm.sh/react-dom@19.0.0\",\n  \"react-dom/client\": \"https://esm.sh/react-dom@19.0.0/client\"\n} }\n</script>\n</head>\n<body>\n<div id=\"boot\">Loading Excalidraw\u2026</div>\n<div id=\"root\"></div>\n<script type=\"module\">\nimport * as React from \"react\";\nimport { createRoot } from \"react-dom/client\";\nimport * as X from \"https://esm.sh/@excalidraw/excalidraw@0.18.1?external=react,react-dom\";\n\nconst h = React.createElement;\nconst post = (msg) => parent.postMessage({ source: \"hermes-excalidraw\", ...msg }, \"*\");\n\nlet api = null;\nlet pendingLoad = null;\nlet lastVersion = -1;\nlet saveTimer = null;\nlet options = { theme: \"light\", fit: true };\n// No save is sent until a file is on the canvas, and none while a new load is in flight.\nlet loaded = false;\nlet loading = false;\n\nconst sceneVersion = (els) => (X.hashElementsVersion ? X.hashElementsVersion(els) : X.getSceneVersion(els));\n\nfunction isSkeleton(elements) {\n  return Array.isArray(elements) && elements.length > 0 && elements.some((el) => el && el.seed === undefined);\n}\n\n// Skeleton arrows that bind two shapes: draw them from edge to edge of those shapes.\n// convertToExcalidrawElements binds the ids but keeps the arrow's own x/y/width/height.\nfunction edgePoint(el, toward, gap) {\n  const a = el.width / 2, b = el.height / 2;\n  const cx = el.x + a, cy = el.y + b;\n  const dx = toward.x - cx, dy = toward.y - cy;\n  if (!dx && !dy) return { x: cx, y: cy };\n  let s;\n  if (el.type === \"ellipse\") s = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);\n  else if (el.type === \"diamond\") s = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);\n  else s = Math.min(Math.abs(dx) ? a / Math.abs(dx) : Infinity, Math.abs(dy) ? b / Math.abs(dy) : Infinity);\n  const len = Math.hypot(dx, dy);\n  return { x: cx + dx * s + (dx / len) * gap, y: cy + dy * s + (dy / len) * gap };\n}\n\nfunction routeArrows(elements) {\n  const byId = new Map(elements.filter((e) => e && e.id).map((e) => [e.id, e]));\n  const box = (e) => e && typeof e.x === \"number\" && typeof e.y === \"number\" && e.width > 0 && e.height > 0;\n  return elements.map((el) => {\n    if (!el || el.seed !== undefined || (el.type !== \"arrow\" && el.type !== \"line\") || Array.isArray(el.points)) return el;\n    const s = el.start && byId.get(el.start.id), t = el.end && byId.get(el.end.id);\n    if (!box(s) || !box(t)) return el;\n    const sc = { x: s.x + s.width / 2, y: s.y + s.height / 2 }, tc = { x: t.x + t.width / 2, y: t.y + t.height / 2 };\n    const p1 = edgePoint(s, tc, 6), p2 = edgePoint(t, sc, 6);\n    return { ...el, x: p1.x, y: p1.y, width: p2.x - p1.x, height: p2.y - p1.y };\n  });\n}\n\nasync function fontsReady() {\n  const wait = (ms) => new Promise((r) => setTimeout(r, ms));\n  try {\n    await Promise.race([\n      Promise.all([\"20px Excalifont\", \"20px Nunito\", \"20px 'Comic Shanns'\", \"20px 'Lilita One'\"].map((f) => document.fonts.load(f))),\n      wait(4000)\n    ]);\n  } catch (e) {}\n}\n\nfunction parseScene(text) {\n  let data = {};\n  if (text && text.trim()) data = JSON.parse(text);\n  let elements = Array.isArray(data.elements) ? data.elements : [];\n  if (isSkeleton(elements)) elements = X.convertToExcalidrawElements(routeArrows(elements), { regenerateIds: false });\n  const restored = X.restore({ ...data, elements }, null, null, { repairBindings: true, refreshDimensions: true });\n  return restored;\n}\n\nlet loadToken = 0;\nasync function applyLoad(msg) {\n  options = { ...options, ...(msg.options || {}) };\n  const token = ++loadToken;\n  loading = true;\n  clearTimeout(saveTimer);\n  // Text sizes are measured at parse time. Measure with the real fonts, not the fallback.\n  await fontsReady();\n  if (token !== loadToken) return;\n  loading = false;\n  let scene;\n  try {\n    scene = parseScene(msg.text);\n  } catch (err) {\n    post({ type: \"error\", message: \"The file is not valid Excalidraw JSON: \" + err.message });\n    return;\n  }\n  const files = scene.files ? Object.values(scene.files) : [];\n  if (files.length) api.addFiles(files);\n  api.updateScene({\n    elements: scene.elements,\n    appState: {\n      viewBackgroundColor: scene.appState.viewBackgroundColor,\n      gridSize: scene.appState.gridSize,\n      gridModeEnabled: scene.appState.gridModeEnabled\n    },\n    captureUpdate: X.CaptureUpdateAction ? X.CaptureUpdateAction.NEVER : undefined\n  });\n  if (msg.resetHistory !== false && api.history && api.history.clear) api.history.clear();\n  lastVersion = sceneVersion(api.getSceneElementsIncludingDeleted());\n  loaded = true;\n  if (options.fit && scene.elements.length) {\n    requestAnimationFrame(() => api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9, animate: false }));\n  }\n  post({ type: \"loaded\", count: scene.elements.length });\n}\n\nfunction flush() {\n  if (!api || !loaded || loading) return;\n  clearTimeout(saveTimer);\n  saveTimer = null;\n  const elements = api.getSceneElementsIncludingDeleted();\n  const version = sceneVersion(elements);\n  if (version === lastVersion) return;\n  lastVersion = version;\n  const data = JSON.parse(X.serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), \"local\"));\n  data.source = \"hermes-excalidraw\";\n  post({ type: \"change\", text: JSON.stringify(data, null, 2) });\n}\n\nfunction onChange(elements) {\n  if (!api || !loaded || loading || sceneVersion(elements) === lastVersion) return;\n  clearTimeout(saveTimer);\n  saveTimer = setTimeout(flush, 400);\n}\n\nfunction App() {\n  const [theme, setTheme] = React.useState(options.theme);\n  const [viewMode, setViewMode] = React.useState(false);\n  React.useEffect(() => {\n    const onMessage = (event) => {\n      const msg = event.data;\n      if (!msg || msg.source !== \"hermes-excalidraw-host\") return;\n      if (msg.type === \"load\") {\n        if (msg.options && msg.options.theme) setTheme(msg.options.theme);\n        if (msg.options && typeof msg.options.viewMode === \"boolean\") setViewMode(msg.options.viewMode);\n        if (api) applyLoad(msg); else pendingLoad = msg;\n      } else if (msg.type === \"theme\") {\n        setTheme(msg.theme);\n      } else if (msg.type === \"viewMode\") {\n        setViewMode(!!msg.value);\n      } else if (msg.type === \"flush\") {\n        flush();\n      }\n    };\n    window.addEventListener(\"message\", onMessage);\n    const onKey = (e) => {\n      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === \"s\") { e.preventDefault(); flush(); post({ type: \"saved-by-key\" }); }\n    };\n    window.addEventListener(\"keydown\", onKey, true);\n    window.addEventListener(\"blur\", flush);\n    return () => { window.removeEventListener(\"message\", onMessage); window.removeEventListener(\"keydown\", onKey, true); };\n  }, []);\n  return h(X.Excalidraw, {\n    theme,\n    viewModeEnabled: viewMode,\n    excalidrawAPI: (a) => {\n      if (api || !a) return;\n      api = a;\n      document.getElementById(\"boot\").remove();\n      if (pendingLoad) { applyLoad(pendingLoad); pendingLoad = null; }\n      post({ type: \"ready\" });\n    },\n    onChange,\n    UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: null } },\n    handleKeyboardGlobally: false\n  });\n}\n\ncreateRoot(document.getElementById(\"root\")).render(h(App));\npost({ type: \"boot\" });\n</script>\n</body>\n</html>\n"
const EDITOR_SRC = 'data:text/html;charset=utf-8,' + encodeURIComponent(EDITOR_HTML)
const EMPTY_SCENE = JSON.stringify({
  type: 'excalidraw', version: 2, source: 'hermes-excalidraw', elements: [],
  appState: { viewBackgroundColor: '#ffffff', gridSize: 20 }, files: {}
}, null, 2)

let CTX = null
const $folder = atom(undefined) // undefined = loading, null = no grant, else { id, name, path }
const $selected = atom(null)

// ---------- helpers ----------

async function refreshFolder() {
  if (!CTX?.files) { $folder.set(null); return }
  const list = await CTX.files.folders()
  const saved = CTX.storage.get('folderId', null)
  $folder.set(list.find(f => f.id === saved) || list.find(f => /excalidraw/i.test(f.name)) || list[0] || null)
}

async function chooseFolder() {
  const r = await CTX.files.requestFolder()
  if (!r.ok) { host.notify({ kind: 'error', message: `Excalidraw: ${r.message || r.error}` }); return }
  if (r.folder) {
    CTX.storage.set('folderId', r.folder.id)
    $folder.set(r.folder)
    queryClient.invalidateQueries({ queryKey: [ID] })
  }
}

function selectDrawing(path) {
  $selected.set(path)
  CTX?.storage.set('selected', path)
}

/** Map a model-written file attr to a path relative to the granted folder, or null. */
function normalizePath(raw, folder) {
  let p = String(raw || '').trim().replace(/\\/g, '/')
  if (folder) {
    const fp = folder.path.replace(/\\/g, '/').replace(/\/+$/, '')
    const tilde = fp.replace(/^\/(Users|home)\/[^/]+/, '~')
    if (p.startsWith(fp + '/')) p = p.slice(fp.length + 1)
    else if (p.startsWith(tilde + '/')) p = p.slice(tilde.length + 1)
  }
  p = p.replace(/^\.\//, '')
  if (!p || p.startsWith('/') || p.startsWith('~') || /^[a-z]:/i.test(p)) return null
  if (p.split('/').some(s => s === '' || s === '.' || s === '..')) return null
  return FILE_RE.test(p) ? p : null
}

function stamp() {
  const d = new Date(), z = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`
}

async function createDrawing() {
  const folder = $folder.get()
  if (!folder) { await chooseFolder(); if (!$folder.get()) return }
  const f = $folder.get()
  const path = `Drawing ${stamp()}.excalidraw`
  const r = await CTX.files.writeText(f.id, path, EMPTY_SCENE, { exclusive: true })
  if (!r.ok) { host.notify({ kind: 'error', message: `Excalidraw: ${r.message || r.error}` }); return }
  selectDrawing(path)
  queryClient.invalidateQueries({ queryKey: [ID, 'list'] })
  host.navigate(ROUTE)
}

function openDrawing(path) {
  selectDrawing(path)
  host.navigate(ROUTE)
}

function revealDrawing(folder, path) {
  CTX.os?.revealPath?.(`${folder.path.replace(/[\\/]+$/, '')}/${path}`)
}

function useAppTheme() {
  const read = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  const [theme, setTheme] = useState(read)
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  return theme
}

const S = {
  muted: { color: 'var(--ui-text-tertiary)', fontSize: 12 },
  row: { display: 'flex', alignItems: 'center', gap: 6 },
  center: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, height: '100%', padding: 16 }
}

// ---------- the canvas (one file) ----------

function Canvas({ folder, path, inline }) {
  const frameRef = useRef(null)
  const theme = useAppTheme()
  const themeRef = useRef(theme)
  themeRef.current = theme
  const st = useRef({ ready: false, text: null, mtime: 0, fitted: false })
  const [status, setStatus] = useState('loading')
  const [message, setMessage] = useState('')

  const send = useCallback(msg => {
    frameRef.current?.contentWindow?.postMessage({ source: 'hermes-excalidraw-host', ...msg }, '*')
  }, [])

  const pushScene = useCallback(() => {
    if (!st.current.ready || st.current.text == null) return
    const fit = inline || !st.current.fitted
    st.current.fitted = true
    send({ type: 'load', text: st.current.text, options: { theme: themeRef.current, fit } })
  }, [inline, send])

  const readFile = useCallback(async () => {
    const r = await CTX.files.readText(folder.id, path)
    if (!r.ok) {
      if (r.error === 'not-found') setStatus('missing')
      else { setMessage(r.message || r.error); setStatus('error') }
      return
    }
    st.current.mtime = r.mtimeMs
    if (r.text === st.current.text) return
    st.current.text = r.text
    setStatus(s => (s === 'loading' || s === 'missing' || s === 'error' ? 'ready' : s))
    pushScene()
  }, [folder.id, path, pushScene])

  useEffect(() => { readFile() }, [readFile])

  // Pick up changes that someone else (the agent, another window) writes to the file.
  const stat = useQuery({
    queryKey: [ID, 'stat', folder.id, path],
    queryFn: () => CTX.files.stat(folder.id, path),
    refetchInterval: 2500
  })
  useEffect(() => {
    const r = stat.data
    if (r?.ok && r.exists && r.mtimeMs && r.mtimeMs !== st.current.mtime) readFile()
  }, [stat.data, readFile])

  useEffect(() => { send({ type: 'theme', theme }) }, [theme, send])

  useEffect(() => {
    const onMessage = async event => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return
      const d = event.data
      if (!d || d.source !== 'hermes-excalidraw') return
      if (d.type === 'ready') {
        st.current.ready = true
        pushScene()
      } else if (d.type === 'change' && typeof d.text === 'string') {
        st.current.text = d.text
        setStatus('saving')
        const r = await CTX.files.writeText(folder.id, path, d.text)
        if (r.ok) { st.current.mtime = r.mtimeMs; setStatus('saved') }
        else {
          setStatus('unsaved')
          host.notify({ kind: 'error', message: `Excalidraw: could not save ${path}: ${r.message || r.error}` })
        }
      } else if (d.type === 'error') {
        host.notify({ kind: 'error', message: `Excalidraw: ${d.message}` })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [folder.id, path, pushScene])

  if (status === 'missing') {
    return jsxs('div', { style: S.center, children: [
      jsx('div', { style: S.muted, children: `${path} does not exist yet.` }),
      jsx(Button, { size: 'sm', variant: 'secondary', onClick: async () => {
        const r = await CTX.files.writeText(folder.id, path, EMPTY_SCENE, { exclusive: true })
        if (r.ok) { setStatus('loading'); readFile() } else host.notify({ kind: 'error', message: r.message || r.error })
      }, children: 'Create empty drawing' })
    ] })
  }
  if (status === 'error') {
    return jsx('div', { style: S.center, children: jsx(ErrorState, { title: 'Cannot open drawing', description: message }) })
  }

  return jsxs('div', { style: { position: 'relative', width: '100%', height: '100%' }, children: [
    jsx(SandboxedFrame, {
      ref: frameRef, src: EDITOR_SRC, title: `Excalidraw: ${path}`, sandbox: 'allow-scripts allow-downloads',
      style: { width: '100%', height: '100%', border: 0, display: 'block' }
    }),
    !inline && jsx('div', {
      style: { position: 'absolute', right: 12, bottom: 12, pointerEvents: 'none', ...S.muted, fontSize: 11 },
      children: status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'unsaved' ? 'Not saved' : ''
    })
  ] })
}

// ---------- inline directive ----------

function NeedFolder({ compact }) {
  return jsxs('div', { style: compact ? { ...S.row, padding: 12 } : S.center, children: [
    jsx('div', { style: S.muted, children: 'Excalidraw needs access to your drawings folder (for example ~/Documents/Excalidraw).' }),
    jsx(Button, { size: 'sm', variant: 'secondary', onClick: chooseFolder, children: 'Choose folder…' })
  ] })
}

function InlineDrawing({ attrs, streaming }) {
  const folder = useValue($folder)
  const [active, setActive] = useState(false)
  const box = {
    border: '1px solid var(--ui-stroke-secondary)', borderRadius: 10, overflow: 'hidden', margin: '8px 0',
    maxWidth: 960, width: '100%'
  }
  if (streaming) return jsx('div', { style: { ...box, padding: 12, ...S.muted }, children: 'Drawing…' })
  if (folder === undefined) return jsx('div', { style: { ...box, padding: 12 }, children: jsx(GlyphSpinner, {}) })
  if (!folder) return jsx('div', { style: box, children: jsx(NeedFolder, { compact: true }) })
  const path = normalizePath(attrs?.file, folder)
  if (!path) {
    return jsx('div', { style: { ...box, padding: 12, ...S.muted }, children:
      `Excalidraw: "${String(attrs?.file || '')}" is not a .excalidraw file inside ${folder.path}.` })
  }
  const h = Math.min(1000, Math.max(240, parseInt(attrs?.height, 10) || 480))
  return jsxs('div', { style: box, onMouseLeave: () => setActive(false), children: [
    jsxs('div', { style: { ...S.row, justifyContent: 'space-between', padding: '6px 10px',
      borderBottom: '1px solid var(--ui-stroke-secondary)', fontSize: 12 }, children: [
      jsx('span', { style: { color: 'var(--ui-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        children: attrs?.title || path }),
      jsxs('span', { style: S.row, children: [
        jsx(Button, { size: 'micro', variant: 'ghost', onClick: () => revealDrawing(folder, path), children: 'Reveal' }),
        jsx(Button, { size: 'micro', variant: 'ghost', onClick: () => openDrawing(path), children: 'Open full screen' })
      ] })
    ] }),
    jsxs('div', { style: { position: 'relative', height: h }, children: [
      jsx(Canvas, { folder, path, inline: true }, path),
      !active && jsx('div', {
        onClick: () => setActive(true),
        title: 'Click to edit',
        style: { position: 'absolute', inset: 0, cursor: 'pointer', display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', padding: 10 },
        children: jsx('span', { style: { fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'var(--ui-bg-quaternary)',
          color: 'var(--ui-text-secondary)' }, children: 'Click to edit' })
      })
    ] })
  ] })
}

// ---------- page ----------

async function listDrawings(folder) {
  const r = await CTX.files.list(folder.id)
  if (!r.ok) throw new Error(r.message || r.error)
  const files = r.entries.filter(e => !e.isDirectory && FILE_RE.test(e.name)).slice(0, 300)
  const stats = await Promise.all(files.map(e => CTX.files.stat(folder.id, e.path)))
  return files.map((e, i) => ({ name: e.name, path: e.path, mtime: stats[i]?.mtimeMs || 0 }))
    .sort((a, b) => b.mtime - a.mtime)
}

function DrawingRow({ item, selected, folder }) {
  const [confirm, setConfirm] = useState(false)
  const label = item.name.replace(FILE_RE, '')
  return jsxs('div', {
    onClick: () => selectDrawing(item.path),
    onMouseLeave: () => setConfirm(false),
    style: { ...S.row, justifyContent: 'space-between', padding: '6px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 13,
      background: selected ? 'var(--ui-bg-quaternary)' : 'transparent', color: 'var(--ui-text-primary)' },
    children: [
      jsx('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: item.path, children: label }),
      selected && jsx(Button, { size: 'micro', variant: 'ghost', onClick: async e => {
        e.stopPropagation()
        if (!confirm) { setConfirm(true); return }
        const r = await CTX.files.trash(folder.id, item.path)
        if (!r.ok) host.notify({ kind: 'error', message: r.message || r.error })
        selectDrawing(null)
        queryClient.invalidateQueries({ queryKey: [ID, 'list'] })
      }, children: confirm ? 'Move to Trash?' : 'Delete' })
    ]
  })
}

function Page() {
  const folder = useValue($folder)
  const selected = useValue($selected)
  const list = useQuery({
    queryKey: [ID, 'list', folder?.id],
    queryFn: () => listDrawings(folder),
    enabled: !!folder,
    refetchInterval: 5000
  })
  const items = list.data || []
  useEffect(() => {
    if (folder && list.data && (!selected || !list.data.some(i => i.path === selected)) && list.data[0]) {
      // Keep a selection that points at a file in a subfolder (from a directive) as is.
      if (!selected || !selected.includes('/')) selectDrawing(list.data[0].path)
    }
  }, [folder, list.data, selected])

  if (folder === undefined) return jsx('div', { style: S.center, children: jsx(GlyphSpinner, {}) })
  if (!folder) return jsx(NeedFolder, {})

  return jsxs('div', { style: { display: 'flex', height: '100%', minHeight: 0 }, children: [
    jsxs('aside', { style: { width: 230, flexShrink: 0, display: 'flex', flexDirection: 'column',
      borderRight: '1px solid var(--ui-stroke-secondary)' }, children: [
      jsxs('div', { style: { ...S.row, justifyContent: 'space-between', padding: '10px 10px 6px' }, children: [
        jsx('span', { style: { fontWeight: 600, fontSize: 13, color: 'var(--ui-text-primary)' }, children: 'Drawings' }),
        jsx(Button, { size: 'xs', variant: 'secondary', onClick: createDrawing, children: 'New' })
      ] }),
      jsx('div', { style: { flex: 1, overflowY: 'auto', padding: '0 6px' }, children:
        list.isError ? jsx('div', { style: { ...S.muted, padding: 8 }, children: String(list.error?.message || list.error) })
        : items.length === 0 ? jsx('div', { style: { ...S.muted, padding: 8 }, children: list.isLoading ? 'Loading…' : 'No drawings yet.' })
        : items.map(item => jsx(DrawingRow, { item, folder, selected: item.path === selected }, item.path)) }),
      jsxs('div', { style: { padding: 10, borderTop: '1px solid var(--ui-stroke-secondary)', ...S.muted, fontSize: 11 }, children: [
        jsx('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: folder.path, children: folder.path }),
        jsxs('div', { style: { ...S.row, marginTop: 4 }, children: [
          jsx(Button, { size: 'micro', variant: 'ghost', onClick: () => CTX.os?.revealPath?.(folder.path), children: 'Reveal' }),
          jsx(Button, { size: 'micro', variant: 'ghost', onClick: chooseFolder, children: 'Change folder' })
        ] })
      ] })
    ] }),
    jsx('main', { style: { flex: 1, minWidth: 0, position: 'relative' }, children:
      selected ? jsx(Canvas, { folder, path: selected, inline: false }, `${folder.id}:${selected}`)
        : jsx('div', { style: S.center, children: jsx(EmptyState, { title: 'No drawing selected', description: 'Click New to start a drawing.' }) }) })
  ] })
}

export default {
  id: ID,
  name: 'Excalidraw',
  register(ctx) {
    CTX = ctx
    $selected.set(ctx.storage.get('selected', null))
    refreshFolder()
    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, data: { path: ROUTE }, render: () => jsx(Page, {}) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, data: { path: ROUTE, label: 'Excalidraw', codicon: 'edit' } },
      { id: 'open', area: PALETTE_AREA, data: { id: 'excalidraw.open', label: 'Excalidraw: Open drawings',
        keywords: ['excalidraw', 'draw', 'diagram', 'whiteboard', 'sketch'], run: () => host.navigate(ROUTE) } },
      { id: 'new', area: PALETTE_AREA, data: { id: 'excalidraw.new', label: 'Excalidraw: New drawing',
        keywords: ['excalidraw', 'new', 'draw', 'whiteboard'], run: createDrawing } },
      { id: 'directive', area: TRANSCRIPT_DIRECTIVE_AREA, data: { name: 'excalidraw',
        render: ({ attrs, streaming }) => jsx(InlineDrawing, { attrs, streaming }) } }
    ])
  }
}
