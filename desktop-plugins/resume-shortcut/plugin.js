// Session switcher on one shortcut (default Cmd+K). Enter opens the picked
// session in a NEW tab; Cmd+Enter opens it in the current tab.
// Cmd+K also opens the command palette by default: remove Cmd+K from
// "Open command palette" in Settings → Keyboard Shortcuts (Cmd+/); Cmd+P stays.
// Remove this folder, or turn the plugin off in Settings → Plugins, to undo.
import { useEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'
import {
  atom,
  Dialog,
  DialogContent,
  DialogTitle,
  host,
  Input,
  KEYBINDS_AREA,
  PALETTE_AREA,
  useQuery,
  useValue
} from '@hermes/plugin-sdk'

const $open = atom(false)
let hostMounted = false // true while the dialog host below is on screen

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Fallback when the statusbar (which carries the dialog host) is hidden:
// the built-in /resume picker. It opens sessions in the current tab.
async function openBuiltInPicker(ctx) {
  // While a turn runs, the composer queues what it receives. Never put
  // `/resume` into that queue.
  if (host.state.busy.get()) {
    host.notify({ kind: 'info', message: 'Show the status bar to switch sessions while a chat is running.' })
    return
  }
  if (host.composer.submit(null, '/resume')) return
  await ctx.runAction('composer.focus')
  await sleep(120)
  if (host.composer.submit(null, '/resume')) return
  host.notify({ kind: 'error', message: 'Open a chat first, then press the shortcut again.' })
}

function openSwitcher(ctx) {
  if (hostMounted) $open.set(true)
  else void openBuiltInPicker(ctx)
}

function titleOf(s) {
  return (s.title || '').trim() || (s.preview || '').trim().slice(0, 80) || s.id
}

function ago(seconds) {
  if (!seconds) return ''
  const d = Date.now() / 1000 - seconds
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))}m`
  if (d < 86400) return `${Math.round(d / 3600)}h`
  return `${Math.round(d / 86400)}d`
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function Switcher() {
  const open = useValue($open)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef(null)

  const { data, isLoading, error } = useQuery({
    enabled: open,
    queryKey: ['resume-shortcut', 'sessions'],
    queryFn: () => host.request('session.list', { limit: 200 }),
    staleTime: 5000
  })

  useEffect(() => {
    if (!open) {
      setQuery('')
      setIndex(0)
    }
  }, [open])

  const current = host.state.focusedStoredSessionId.get()
  const rows = useMemo(() => {
    // Hide empty drafts: a new chat or tab gets a `local-<hash>` row before
    // the first message, and opening one shows a blank chat.
    const all = (data?.sessions ?? []).filter(s => (s.message_count || 0) > 0)
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return all
    return all.filter(s => {
      const hay = `${s.title || ''} ${s.preview || ''} ${s.id}`.toLowerCase()
      return words.every(w => hay.includes(w))
    })
  }, [data, query])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-row="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const pick = (s, inPlace) => {
    if (!s) return
    $open.set(false)
    void host.openSession(s.id, { intent: inPlace ? 'in-place' : 'tab' }).catch(e =>
      host.notify({ kind: 'error', message: `Could not open session: ${e?.message || e}` })
    )
  }

  const onKeyDown = e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex(i => Math.min(rows.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      pick(rows[index], e.metaKey || e.ctrlKey)
    }
  }

  const status = error
    ? `Error: ${error.message || error}`
    : isLoading
      ? 'Loading sessions…'
      : rows.length === 0
        ? 'No sessions match.'
        : null

  return jsx(Dialog, {
    open,
    onOpenChange: v => $open.set(v),
    children: jsxs(DialogContent, {
      showCloseButton: false,
      // Pin the top edge. The core dialog centers on its height, so a shorter
      // result list would move the search box on every keystroke.
      style: { padding: 0, maxWidth: '40rem', width: 'min(40rem, calc(100vw - 2rem))', top: '14vh', translate: '-50% 0' },
      children: [
        jsx(DialogTitle, {
          style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' },
          children: 'Switch session'
        }),
        jsx('div', {
          style: { padding: '10px 10px 6px' },
          children: jsx(Input, {
            autoFocus: true,
            value: query,
            placeholder: 'Search sessions…   Enter = new tab · ⌘Enter = this tab',
            onChange: e => setQuery(e.target.value),
            onKeyDown
          })
        }),
        jsxs('div', {
          ref: listRef,
          style: { height: 'min(24rem, 60vh)', overflowY: 'auto', padding: '2px 6px 8px' },
          children: [
            status
              ? jsx('div', { style: { padding: '14px 10px', color: 'var(--ui-text-tertiary)', fontSize: 13 }, children: status })
              : null,
            ...rows.map((s, i) =>
              jsxs(
                'div',
                {
                  'data-row': i,
                  onMouseMove: () => i !== index && setIndex(i),
                  onClick: e => pick(s, e.metaKey || e.ctrlKey),
                  style: {
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 10,
                    padding: '7px 10px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    background: i === index ? 'var(--ui-bg-quaternary, var(--ui-bg-quinary))' : 'transparent'
                  },
                  children: [
                    jsxs('div', {
                      style: { minWidth: 0, flex: 1 },
                      children: [
                        jsx('div', {
                          style: { ...ellipsis, fontSize: 13.5 },
                          children: titleOf(s) + (s.id === current || s._lineage_root_id === current ? '  ·  current' : '')
                        }),
                        s.title && s.preview
                          ? jsx('div', {
                              style: { ...ellipsis, fontSize: 12, color: 'var(--ui-text-tertiary)' },
                              children: s.preview
                            })
                          : null
                      ]
                    }),
                    jsx('span', {
                      style: { flexShrink: 0, fontSize: 11.5, color: 'var(--ui-text-quaternary)' },
                      children: ago(s.started_at)
                    })
                  ]
                },
                s.id
              )
            )
          ]
        })
      ]
    })
  })
}

// Mounted through the statusbar so the dialog lives as long as the window.
// It draws no chip; the Dialog portals itself to the top of the page.
function SwitcherHost() {
  useEffect(() => {
    hostMounted = true
    return () => {
      hostMounted = false
      $open.set(false)
    }
  }, [])
  return jsx(Switcher, {})
}

export default {
  id: 'resume-shortcut',
  name: 'Resume shortcut',
  description: 'One shortcut opens a session switcher. Enter opens the session in a new tab.',
  register(ctx) {
    ctx.registerMany([
      { id: 'host', area: 'statusBar.right', render: SwitcherHost },
      {
        id: 'keybind',
        area: KEYBINDS_AREA,
        data: {
          // New id: the saved override for the old id 'resume-shortcut.open' is
          // an empty list (unbound), and it would keep hiding the Cmd+K default.
          id: 'resume-shortcut.switch',
          label: 'Resume session…',
          category: 'session',
          defaults: ['mod+k'],
          run: () => openSwitcher(ctx)
        }
      },
      {
        id: 'palette',
        area: PALETTE_AREA,
        data: {
          id: 'resume-shortcut.open',
          label: 'Resume session…',
          keywords: ['resume', 'session', 'switch', 'recent'],
          run: () => openSwitcher(ctx)
        }
      }
    ])
  }
}
