// BTW sidebar: a Claude-style side panel for /btw side questions.
// - Answers render with the same Markdown renderer, font and size as the main chat.
// - Ask from the panel input, or type /btw <question> in the main composer.
// - Show/hide: the "btw" chip in the status bar, ⌘⌥/ , the × in the panel header, Esc in its input, or ⌘K.
// - History: kept per chat (stored session id) across app restarts, and appended
//   to one Markdown file per chat. Default folder: the plugin data folder
//   (~/Library/Application Support/Hermes/plugin-files/data/btw-sidebar).
//   ⌘K → "BTW: Choose folder for history files…" writes them elsewhere (e.g. an Obsidian vault).
// - The dim /btw rows in the main transcript are hidden (toggle in ⌘K).
// Remove this folder, or turn the plugin off in Settings → Plugins, to undo.
import { useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'
import {
  atom,
  Button,
  Codicon,
  GlyphSpinner,
  host,
  KEYBINDS_AREA,
  MessageTextContent,
  PALETTE_AREA,
  Textarea,
  Tip,
  useValue
} from '@hermes/plugin-sdk'

const PLUGIN_ID = 'btw-sidebar'
const PANE_ID = `${PLUGIN_ID}:pane`
// Where Electron puts this plugin's private data folder (display + reveal only).
// The renderer has no os.homedir(), so resolveDataDir() derives it from the gateway's
// HERMES_HOME (config.get profile) at load. Until then the path is the '~' form.
const DATA_SUFFIX = 'Library/Application Support/Hermes/plugin-files/data/btw-sidebar'
let DATA_DIR = `~/${DATA_SUFFIX}`

async function resolveDataDir() {
  try {
    const res = await host.request('config.get', { key: 'profile' })
    const home = String(res?.home || '')
    // Windows: HERMES_HOME is %LOCALAPPDATA%\hermes, Electron userData is %APPDATA%\Hermes
    const w = home.match(/^(.*?)[\\/]AppData[\\/]Local[\\/]hermes([\\/]|$)/i)
    if (w) {
      DATA_DIR = `${w[1]}\\AppData\\Roaming\\Hermes\\plugin-files\\data\\btw-sidebar`
    } else {
      // macOS: ~/.hermes or ~/.hermes/profiles/<name> -> the user's home directory
      const m = home.match(/^(.*?)\/\.hermes(\/|$)/)
      if (!m) return
      DATA_DIR = `${m[1]}/${DATA_SUFFIX}`
    }
    const cur = $folder.get()
    if (cur.id === 'data') $folder.set({ id: 'data', path: DATA_DIR })
  } catch {
    // keep the '~' form; reveal falls back to an error toast
  }
}

const MAX_ENTRIES_PER_CHAT = 100
const MAX_CHATS = 80
const PENDING_TTL_MS = 180000

// chat key (stored session id, else runtime id) -> [{ key, taskId, question, text, pending, error, at, filed }]
const $threads = atom({})
const $hideRows = atom(true)
const $open = atom(false)
// { id: 'data' | <grant id>, path }
const $folder = atom({ id: 'data', path: DATA_DIR })

let seq = 0
let ctxRef = null

// ── Chat identity ──────────────────────────────────────────────────────────
// Runtime ids change on reconnect; stored ids do not. Learn the pairing from
// the focused chat, and key all history by the stored id.
const runtimeToStored = new Map()

function rememberFocus() {
  const runtime = host.state.focusedSessionId.get()
  const stored = host.state.focusedStoredSessionId.get()
  if (runtime && stored) runtimeToStored.set(runtime, stored)
}

function keyForRuntime(runtime) {
  if (!runtime) return null
  if (runtimeToStored.has(runtime)) return runtimeToStored.get(runtime)
  if (runtime === host.state.focusedSessionId.get()) return host.state.focusedStoredSessionId.get() || runtime
  return runtime
}

const currentKey = () => host.state.focusedStoredSessionId.get() || host.state.focusedSessionId.get()

// ── Thread store ───────────────────────────────────────────────────────────
function addEntry(chat, entry) {
  const key = `e${Date.now().toString(36)}${++seq}`
  const all = $threads.get()
  $threads.set({ ...all, [chat]: [...(all[chat] ?? []), { key, at: Date.now(), ...entry }] })
  return key
}

// Patch the first entry that matches: in `chat` first, then in any chat.
// Returns { chat, entry } for the patched entry, or null.
function patchEntry(chat, match, patch) {
  const all = $threads.get()
  const order = [chat, ...Object.keys(all).filter(k => k !== chat)]
  for (const id of order) {
    const list = all[id] ?? []
    const i = list.findIndex(match)
    if (i < 0) continue
    const next = list.slice()
    next[i] = { ...next[i], ...patch }
    $threads.set({ ...all, [id]: next })
    return { chat: id, entry: next[i] }
  }
  return null
}

function hasTask(chat, taskId) {
  return Boolean(taskId) && ($threads.get()[chat] ?? []).some(e => e.taskId === taskId)
}

// ── Persistence 1: in-app history (ctx.storage) ────────────────────────────
function loadHistory(ctx) {
  const saved = ctx.storage.get('history', {})
  const clean = {}
  for (const [chat, list] of Object.entries(saved || {})) {
    if (!Array.isArray(list)) continue
    const done = list.filter(e => e && !e.pending && e.text)
    if (done.length) clean[chat] = done
  }
  $threads.set(clean)
}

function saveHistory() {
  const chats = Object.entries($threads.get())
    .map(([chat, list]) => [chat, list.filter(e => !e.pending && e.text).slice(-MAX_ENTRIES_PER_CHAT)])
    .filter(([, list]) => list.length)
    .sort((a, b) => (b[1][b[1].length - 1]?.at ?? 0) - (a[1][a[1].length - 1]?.at ?? 0))
    .slice(0, MAX_CHATS)
  ctxRef?.storage.set('history', Object.fromEntries(chats))
}

let cancelSave = null
function scheduleSave() {
  cancelSave?.()
  cancelSave = ctxRef?.setTimeout(saveHistory, 400) ?? null
}

// ── Persistence 2: one Markdown file per chat (ctx.files) ──────────────────
let titleCache = { at: 0, rows: [] }

async function chatTitle(chat) {
  try {
    if (Date.now() - titleCache.at > 60000) {
      const res = await host.request('session.list', { limit: 300 })
      titleCache = { at: Date.now(), rows: res?.sessions ?? [] }
    }
    const row = titleCache.rows.find(s => s.id === chat || s._lineage_root_id === chat)
    return (row?.title || row?.preview || '').trim()
  } catch {
    return ''
  }
}

function slug(text) {
  return (
    text
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9 _-]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60)
      .trim() || 'chat'
  )
}

const pad = n => String(n).padStart(2, '0')
const fmtDate = ms => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const fmtTime = ms => {
  const d = new Date(ms)
  return `${fmtDate(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function fileNameFor(chat, at) {
  const names = ctxRef.storage.get('files', {})
  const folderId = $folder.get().id
  const known = names[`${folderId}|${chat}`]
  if (known) return known
  const title = await chatTitle(chat)
  const name = `btw ${fmtDate(at)} ${slug(title)} ${chat.replace(/[^A-Za-z0-9]/g, '').slice(-6)}.md`
  ctxRef.storage.set('files', { ...ctxRef.storage.get('files', {}), [`${folderId}|${chat}`]: name })
  return name
}

const quote = text =>
  text
    .split('\n')
    .map(line => `> ${line}`)
    .join('\n')

let writeChain = Promise.resolve()
let warnedWrite = false

function appendToFile(chat, entry) {
  writeChain = writeChain
    .then(async () => {
      const files = ctxRef?.files
      if (!files || entry.filed || !entry.text) return
      const folder = $folder.get().id
      const name = await fileNameFor(chat, entry.at)
      const prev = await files.readText(folder, name)
      let body = prev.ok ? prev.text : ''
      if (!body) {
        const title = (await chatTitle(chat)) || 'Untitled chat'
        body = `# btw · ${title}\n\n- Chat: \`${chat}\`\n- Started: ${fmtTime(entry.at)}\n\n`
      } else if (!body.endsWith('\n')) {
        body += '\n'
      }
      const block = [
        `## ${fmtTime(entry.at)}${entry.taskId ? ` · ${entry.taskId}` : ''}`,
        '',
        quote(entry.question || '(question not captured)'),
        '',
        entry.text,
        '',
        '---',
        ''
      ].join('\n')
      const res = await files.writeText(folder, name, body + block)
      if (res.ok) {
        patchEntry(chat, e => e.key === entry.key, { filed: true })
        scheduleSave()
      } else if (!warnedWrite) {
        warnedWrite = true
        host.notify({ kind: 'error', message: `BTW history file not written: ${res.message || res.error}` })
      }
    })
    .catch(err => host.notify({ kind: 'error', message: `BTW history file not written: ${err?.message || err}` }))
  return writeChain
}

async function chooseFolder() {
  const res = await ctxRef.files.requestFolder()
  if (!res.ok || !res.folder) return
  const next = { id: res.folder.id, path: res.folder.path }
  $folder.set(next)
  ctxRef.storage.set('folder', next)
  warnedWrite = false
  host.notify({ kind: 'info', message: `BTW history files now go to ${next.path}` })
}

function useDefaultFolder() {
  const next = { id: 'data', path: DATA_DIR }
  $folder.set(next)
  ctxRef.storage.set('folder', next)
  warnedWrite = false
  host.notify({ kind: 'info', message: `BTW history files now go to ${DATA_DIR}` })
}

async function revealHistory(chat) {
  const folder = $folder.get()
  const name = chat ? ctxRef.storage.get('files', {})[`${folder.id}|${chat}`] : null
  const ok = await ctxRef.os.revealPath(name ? `${folder.path}/${name}` : folder.path)
  if (!ok) host.notify({ kind: 'error', message: `Could not open ${folder.path}` })
}

// ── Show / hide ────────────────────────────────────────────────────────────
function frontPane() {
  try {
    host.undismissPane?.(PANE_ID)
    host.revealPane?.(PANE_ID)
  } catch {
    /* older host */
  }
}

function setOpen(next) {
  if ($open.get() === next) {
    if (next) frontPane()
    return
  }
  $open.set(next)
  ctxRef?.storage.set('open', next)
}

const toggle = () => setOpen(!$open.get())

// ── Ask ────────────────────────────────────────────────────────────────────
function errorText(raw) {
  const text = String(raw?.message ?? raw ?? '')
  if (/permission_denied/.test(text)) {
    return 'permission_denied. The gateway refused /btw for this chat. Two usual causes: the app connection is not attached to this chat (click its tab, then ask again), or the chat is not a desktop chat (for example a Telegram chat).'
  }
  return text
}

async function requestBtw(sid, q) {
  try {
    return await host.request('prompt.btw', { session_id: sid, text: q })
  } catch (err) {
    if (!/permission_denied/.test(err?.message || String(err))) throw err
    // The gateway sends the answer on this connection's event subscription.
    // Attach the chat once (the call core uses after sleep/wake), then retry once.
    const stored = host.state.focusedStoredSessionId.get()
    if (!stored) throw err
    const resumed = await host.request('session.resume', { session_id: stored, source: 'desktop', omit_messages: true })
    if (resumed?.session_id) runtimeToStored.set(resumed.session_id, stored)
    return await host.request('prompt.btw', { session_id: resumed?.session_id || sid, text: q })
  }
}

function finish(found) {
  if (!found) return
  scheduleSave()
  if (found.entry?.text && !found.entry.filed) void appendToFile(found.chat, found.entry)
}

async function ask(question) {
  rememberFocus()
  const sid = host.state.focusedSessionId.get()
  const chat = currentKey()
  const q = question.trim()
  if (!q) return
  if (!sid || !chat) {
    host.notify({ kind: 'error', message: 'Open a chat first. /btw asks about the current chat.' })
    return
  }
  const key = addEntry(chat, { question: q, pending: true })
  try {
    const res = await requestBtw(sid, q)
    const taskId = String(res?.task_id ?? '').trim()
    // The answer can arrive before this reply on a fast model. That answer is
    // already in its own entry (and its file block), so fold it into ours.
    const all = $threads.get()
    const earlyChat = taskId && Object.keys(all).find(k => (all[k] ?? []).some(e => e.taskId === taskId && e.key !== key))
    if (earlyChat) {
      const done = all[earlyChat].find(e => e.taskId === taskId && e.key !== key)
      const cleaned = { ...all, [earlyChat]: all[earlyChat].filter(e => e.key !== done.key) }
      cleaned[chat] = (cleaned[chat] ?? []).map(e =>
        e.key === key ? { ...e, taskId, text: done.text, error: done.error, pending: false, filed: true } : e
      )
      $threads.set(cleaned)
      scheduleSave()
    } else {
      patchEntry(chat, e => e.key === key, { taskId })
    }
  } catch (err) {
    patchEntry(chat, e => e.key === key, { pending: false, error: errorText(err) })
  }
}

function onBtwComplete(event) {
  const sid = event?.session_id
  const p = event?.payload ?? {}
  const text = typeof p.text === 'string' ? p.text.trim() : ''
  if (!sid || !text) return
  const chat = keyForRuntime(sid)
  const taskId = String(p.task_id ?? '').trim()
  const question = typeof p.question === 'string' ? p.question.trim() : ''
  // A duplicate delivery (two sockets) of an answer we already hold.
  if (taskId && Object.values($threads.get()).some(list => list.some(e => e.taskId === taskId && !e.pending))) return
  // The side agent reports a failure as "error: <reason>".
  const result = /^error:/i.test(text)
    ? { pending: false, error: errorText(text.replace(/^error:\s*/i, '')) }
    : { pending: false, text }
  let found = taskId ? patchEntry(chat, e => e.taskId === taskId, { ...result, ...(question ? { question } : {}) }) : null
  if (!found && question) {
    // A question sent from the panel whose RPC reply has not arrived yet.
    found = patchEntry(chat, e => e.pending && !e.taskId && e.question === question, { taskId, ...result })
  }
  if (!found) {
    // A /btw typed in the main composer before the plugin saw its row.
    const key = addEntry(chat, { taskId, question, ...result })
    found = { chat, entry: $threads.get()[chat].find(e => e.key === key) }
  }
  finish(found)
  if (sid === host.state.focusedSessionId.get()) setOpen(true)
}

// ── Hide the dim /btw rows in the main transcript ─────────────────────────
const ACK_RE = /^\s*\/btw\b[\s\S]*answering from a conversation snapshot/
const ANSWER_RE = /^\s*\[btw[\s"(\]]/
// Task ids already on screen when the plugin loaded: old rows, never pending.
const knownTaskIds = new Set()
let initialScanDone = false

function scanRows(root) {
  const rows = root.querySelectorAll('[data-slot="aui_system-message-root"]:not([data-btw-seen])')
  if (!rows.length) {
    initialScanDone = true
    return
  }
  const answered = new Set()
  for (const el of root.querySelectorAll('[data-slot="aui_system-message-root"]')) {
    const m = (el.textContent || '').match(/^\s*\[btw[\s\S]*?\((btw_[A-Za-z0-9]+)\)\]/)
    if (m) answered.add(m[1])
  }
  for (const row of rows) {
    row.setAttribute('data-btw-seen', '')
    const text = row.textContent || ''
    const taskId = (text.match(/\b(btw_[A-Za-z0-9]+)\b/) || [])[1]
    if (ACK_RE.test(text)) {
      row.setAttribute('data-btw-row', 'ack')
      if (!taskId) continue
      const fresh = initialScanDone && !knownTaskIds.has(taskId) && !answered.has(taskId)
      knownTaskIds.add(taskId)
      // A /btw typed in the main composer: open the panel with a pending entry.
      rememberFocus()
      const chat = currentKey()
      const anywhere = Object.values($threads.get()).some(list => list.some(e => e.taskId === taskId))
      if (fresh && chat && !anywhere && !hasTask(chat, taskId)) {
        addEntry(chat, { taskId, question: '', pending: true })
        setOpen(true)
        // Never leave a spinner forever if the answer event is lost.
        ctxRef?.setTimeout(() => {
          patchEntry(chat, e => e.taskId === taskId && e.pending, {
            pending: false,
            error: 'No answer arrived after 3 minutes.'
          })
        }, PENDING_TTL_MS)
      }
    } else if (ANSWER_RE.test(text)) {
      row.setAttribute('data-btw-row', 'answer')
      if (taskId) knownTaskIds.add(taskId)
    }
  }
  initialScanDone = true
}

function installRowHider(ctx) {
  const style = document.createElement('style')
  style.id = 'btw-sidebar-hide-rows'
  const apply = () => {
    style.textContent = $hideRows.get() ? '[data-btw-row]{display:none !important}' : ''
  }
  apply()
  document.head.appendChild(style)
  const unlisten = $hideRows.listen(apply)
  let queued = false
  const observer = new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      scanRows(document)
    })
  })
  observer.observe(document.body, { childList: true, subtree: true })
  scanRows(document)
  ctx.onDispose(() => {
    observer.disconnect()
    unlisten()
    style.remove()
    for (const el of document.querySelectorAll('[data-btw-seen]')) {
      el.removeAttribute('data-btw-seen')
      el.removeAttribute('data-btw-row')
    }
  })
}

// ── UI ─────────────────────────────────────────────────────────────────────
// The main chat scales its type inside [data-slot='aui_thread-content'] only
// (styles.css). The pane is outside that scope, so it re-declares the same
// variables. Without them the Markdown renderer falls back to the unscaled size.
const chatScope = {
  '--conversation-text-scale': 'var(--chat-text-scale, 1)',
  '--conversation-text-font-size': 'calc(var(--conversation-text-base-size, 0.8125rem) * var(--chat-text-scale, 1))',
  '--conversation-tool-font-size': 'calc(var(--conversation-tool-base-size, 0.6875rem) * var(--chat-text-scale, 1))',
  '--conversation-caption-font-size': 'calc(var(--conversation-caption-base-size, 0.75rem) * var(--chat-text-scale, 1))',
  '--conversation-line-height': 'calc(var(--conversation-base-line-height, 1.125rem) * var(--chat-text-scale, 1))',
  '--conversation-caption-line-height': 'calc(var(--conversation-caption-base-line-height, 1rem) * var(--chat-text-scale, 1))'
}

const chatText = {
  fontSize: 'var(--conversation-text-font-size)',
  lineHeight: 'var(--dt-line-height, 1.5)',
  color: 'var(--foreground)'
}

const iconBtn = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 24,
  height: 24,
  borderRadius: 6,
  border: 'none',
  background: 'transparent',
  color: 'var(--ui-text-secondary)',
  cursor: 'pointer'
}

function IconButton({ label, icon, onClick }) {
  return jsx(Tip, {
    label,
    children: jsx('button', {
      type: 'button',
      'aria-label': label,
      style: iconBtn,
      onClick,
      children: jsx(Codicon, { name: icon, size: '0.875rem' })
    })
  })
}

function Question({ text }) {
  return jsx('div', {
    style: { display: 'flex', justifyContent: 'flex-end' },
    children: jsx('div', {
      'data-selectable-text': 'true',
      style: {
        ...chatText,
        cursor: 'text',
        maxWidth: '85%',
        padding: '6px 12px',
        borderRadius: 14,
        background: 'var(--ui-bg-quaternary, var(--ui-bg-quinary, var(--muted)))',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere'
      },
      children: text
    })
  })
}

function Entry({ entry, showDate }) {
  return jsxs('div', {
    style: { display: 'flex', flexDirection: 'column', gap: 8 },
    children: [
      showDate
        ? jsx('div', {
            style: { alignSelf: 'center', fontSize: 11, color: 'var(--ui-text-quaternary, var(--ui-text-tertiary))' },
            children: fmtTime(entry.at)
          })
        : null,
      entry.question ? jsx(Question, { text: entry.question }) : null,
      entry.pending
        ? jsxs('div', {
            style: { display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ui-text-tertiary)', fontSize: 12 },
            children: [jsx(GlyphSpinner, {}), 'Answering from a snapshot of this chat…']
          })
        : entry.error
          ? jsx('div', {
              'data-selectable-text': 'true',
              style: { color: 'var(--ui-error, #e5484d)', fontSize: 12, lineHeight: 1.5 },
              children: `Error: ${entry.error}`
            })
          : jsx('div', {
              // The app sets user-select: none on <body>; this opts the answer back in (styles.css).
              'data-selectable-text': 'true',
              style: { ...chatText, minWidth: 0, overflowWrap: 'anywhere', cursor: 'text' },
              children: jsx(MessageTextContent, { text: entry.text || '' })
            })
    ]
  })
}

function BtwPane() {
  const stored = useValue(host.state.focusedStoredSessionId)
  const runtime = useValue(host.state.focusedSessionId)
  const chat = stored || runtime
  const threads = useValue($threads)
  const entries = (chat && threads[chat]) || []
  const [draft, setDraft] = useState('')
  const listRef = useRef(null)

  useEffect(() => {
    if (runtime && stored) runtimeToStored.set(runtime, stored)
  }, [runtime, stored])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [chat, entries.length, entries[entries.length - 1]?.pending])

  const send = () => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
    void ask(q)
  }

  // Clears this chat from the sidebar and the in-app history. The Markdown file stays.
  const clear = () => {
    if (!chat) return
    const { [chat]: _drop, ...rest } = $threads.get()
    $threads.set(rest)
    scheduleSave()
  }

  return jsxs('div', {
    style: { ...chatScope, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
    children: [
      jsxs('div', {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          padding: '6px 8px 6px 12px',
          borderBottom: '1px solid var(--ui-stroke-tertiary, var(--border))',
          color: 'var(--ui-text-secondary)',
          fontSize: 12
        },
        children: [
          jsx(Codicon, { name: 'comment-discussion', size: '0.875rem' }),
          jsx('span', { style: { flex: 1, fontWeight: 600, marginLeft: 4 }, children: 'btw' }),
          entries.length
            ? jsx(IconButton, { label: 'Show the Markdown history file', icon: 'go-to-file', onClick: () => void revealHistory(chat) })
            : null,
          entries.length
            ? jsx(IconButton, { label: 'Clear this chat from the sidebar (the Markdown file stays)', icon: 'clear-all', onClick: clear })
            : null,
          jsx(IconButton, { label: 'Hide (⌘⌥/)', icon: 'close', onClick: () => setOpen(false) })
        ]
      }),
      jsx('div', {
        ref: listRef,
        style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 14px 8px', display: 'flex', flexDirection: 'column', gap: 18 },
        children: entries.length
          ? entries.map((e, i) =>
              jsx(Entry, { entry: e, showDate: i === 0 || e.at - entries[i - 1].at > 30 * 60000 }, e.key)
            )
          : jsx('div', {
              style: { color: 'var(--ui-text-tertiary)', fontSize: 12.5, lineHeight: 1.6, padding: '8px 2px' },
              children: chat
                ? 'Ask a quick question about this chat. The main task keeps running. Answers stay here for this chat and go to a Markdown file.'
                : 'Open a chat to ask a side question.'
            })
      }),
      jsxs('div', {
        style: { padding: 10, borderTop: '1px solid var(--ui-stroke-tertiary, var(--border))', display: 'flex', gap: 8, alignItems: 'flex-end' },
        children: [
          jsx(Textarea, {
            value: draft,
            rows: 2,
            disabled: !runtime,
            placeholder: 'Ask a side question…',
            style: { ...chatText, flex: 1, resize: 'none', minHeight: 44, maxHeight: 160 },
            onChange: e => setDraft(e.target.value),
            onKeyDown: e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setOpen(false)
              }
            }
          }),
          jsx(Button, { size: 'sm', disabled: !runtime || !draft.trim(), onClick: send, children: 'Ask' })
        ]
      })
    ]
  })
}

// Status-bar chip: always visible, shows/hides the sidebar, spins while an answer is pending.
function BtwChip() {
  const open = useValue($open)
  const stored = useValue(host.state.focusedStoredSessionId)
  const runtime = useValue(host.state.focusedSessionId)
  const threads = useValue($threads)
  const chat = stored || runtime
  const pending = ((chat && threads[chat]) || []).some(e => e.pending)
  return jsx(Tip, {
    label: open ? 'Hide btw sidebar (⌘⌥/)' : 'Show btw sidebar (⌘⌥/)',
    children: jsxs('button', {
      type: 'button',
      onClick: toggle,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        height: 20,
        padding: '0 6px',
        borderRadius: 5,
        border: 'none',
        cursor: 'pointer',
        fontSize: 11,
        background: open ? 'var(--ui-bg-quaternary, transparent)' : 'transparent',
        color: open ? 'var(--ui-text-primary, var(--foreground))' : 'var(--ui-text-tertiary)'
      },
      children: [
        pending ? jsx(GlyphSpinner, {}) : jsx(Codicon, { name: 'comment-discussion', size: '0.75rem' }),
        'btw'
      ]
    })
  })
}

// ── Register ───────────────────────────────────────────────────────────────
const paneContribution = {
  id: 'pane',
  area: 'panes',
  title: 'btw',
  render: () => jsx(BtwPane, {}),
  data: {
    placement: 'right',
    dock: { pane: 'workspace', pos: 'right' },
    width: '420px',
    minWidth: '300px'
  }
}

const palette = (id, label, keywords, run) => ({
  id: `palette-${id}`,
  area: PALETTE_AREA,
  data: { id: `btw-sidebar.${id}`, label, keywords, run }
})

export default {
  id: PLUGIN_ID,
  name: 'BTW sidebar',
  description: 'Shows /btw side questions in a sidebar you can show and hide. Keeps the history per chat and in Markdown files.',
  register(ctx) {
    ctxRef = ctx
    $hideRows.set(ctx.storage.get('hideRows', true))
    $open.set(ctx.storage.get('open', false))
    const saved = ctx.storage.get('folder', null)
    $folder.set(saved && saved.id !== 'data' ? saved : { id: 'data', path: DATA_DIR })
    resolveDataDir()
    loadHistory(ctx)

    rememberFocus()
    const unlistenRuntime = host.state.focusedSessionId.listen(rememberFocus)
    const unlistenStored = host.state.focusedStoredSessionId.listen(rememberFocus)

    // The pane exists only while open: removing the contribution removes its zone.
    let disposePane = null
    const syncPane = open => {
      if (open && !disposePane) {
        disposePane = ctx.register(paneContribution)
        ctx.setTimeout(frontPane, 0)
      } else if (!open && disposePane) {
        disposePane()
        disposePane = null
      }
    }
    syncPane($open.get())
    const unlistenOpen = $open.listen(syncPane)
    ctx.onDispose(() => {
      unlistenOpen()
      unlistenRuntime()
      unlistenStored()
      disposePane?.()
      disposePane = null
      saveHistory()
    })

    ctx.onEvent('btw.complete', onBtwComplete)
    installRowHider(ctx)

    ctx.registerMany([
      { id: 'chip', area: 'statusBar.right', order: -10, render: () => jsx(BtwChip, {}) },
      {
        id: 'keybind',
        area: KEYBINDS_AREA,
        data: {
          id: 'btw-sidebar.toggle',
          label: 'Show/hide BTW sidebar',
          category: 'view',
          defaults: ['mod+alt+/'],
          run: toggle
        }
      },
      palette('toggle', 'BTW: Show/hide side-question sidebar', ['btw', 'side', 'question', 'sidebar'], toggle),
      palette('open-folder', 'BTW: Open history folder', ['btw', 'history', 'folder', 'markdown'], () => void revealHistory(null)),
      palette('choose-folder', 'BTW: Choose folder for history files…', ['btw', 'history', 'folder', 'obsidian'], () => void chooseFolder()),
      palette('default-folder', 'BTW: Use the default history folder', ['btw', 'history', 'folder', 'default'], useDefaultFolder),
      palette('toggle-rows', 'BTW: Show/hide /btw rows in the main chat', ['btw', 'hide', 'rows', 'transcript'], () => {
        const next = !$hideRows.get()
        $hideRows.set(next)
        ctx.storage.set('hideRows', next)
        host.notify({ kind: 'info', message: next ? '/btw rows hidden in the main chat.' : '/btw rows shown in the main chat.' })
      })
    ])
  }
}
