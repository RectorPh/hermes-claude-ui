// Composer click-to-focus: the chat input takes the caret only when you click it
// (or type, or the app focuses it from a click/key such as "New chat").
//
// Why: core has "focus follows mouse" (app/chat/composer/floating-target.ts). On every
// pointermove over a chat surface it focuses the composer, unless a text selection
// is active. So after you highlight text and click elsewhere to clear it, the next
// mouse move puts a blinking caret in the composer.
//
// How: core focuses through focusComposerInput(): el.focus(), then placeCaretEnd()
// (Selection.addRange), then one rAF retry and one setTimeout(0) retry. This plugin
// drops composer focus and composer caret writes that run inside a pointermove
// dispatch, plus the two retries that follow it (no event, within RETRY_MS).
// Typing a printable key still focuses the composer (core type-to-focus runs in keydown).
// Remove this folder, or turn the plugin off in Settings -> Plugins, to undo.

const ID = 'composer-click-focus'
const EDITOR = '[data-slot="composer-rich-input"]'
const HOVER_EVENTS = new Set(['pointermove', 'pointerover', 'pointerenter', 'mousemove', 'mouseover'])
// Core retries in the next frame and in a 0ms timeout; both land well inside this.
const RETRY_MS = 120
const DEBUG = false

const log = (...args) => DEBUG && console.debug('[composer-click-focus]', ...args)

export default {
  id: ID,
  name: 'Composer click-to-focus',
  description: 'The chat input takes focus only when you click it or type, not when the mouse moves over the chat.',
  register(ctx) {
    const origFocus = HTMLElement.prototype.focus
    const origAddRange = Selection.prototype.addRange
    let suppressUntil = 0

    const inEditor = node => {
      const el = node instanceof Element ? node : node?.parentElement

      return Boolean(el?.closest(EDITOR))
    }

    // True for a hover-driven call, or a no-event retry right after one.
    function hoverDriven() {
      const type = window.event?.type

      if (type && HOVER_EVENTS.has(type)) {
        suppressUntil = performance.now() + RETRY_MS

        return true
      }

      return !type && performance.now() < suppressUntil
    }

    // Any real user action ends the suppress window at once, so a click or key
    // that focuses the composer right after a mouse move is never dropped.
    const clearSuppress = () => {
      suppressUntil = 0
    }

    function focus(...args) {
      if (this instanceof HTMLElement && this.matches?.(EDITOR) && document.activeElement !== this && hoverDriven()) {
        log('blocked hover focus')

        return
      }

      return origFocus.apply(this, args)
    }

    function addRange(range) {
      if (range && inEditor(range.startContainer) && !inEditor(document.activeElement) && hoverDriven()) {
        log('blocked hover caret')

        return
      }

      return origAddRange.call(this, range)
    }

    HTMLElement.prototype.focus = focus
    Selection.prototype.addRange = addRange

    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      window.addEventListener(type, clearSuppress, true)
    }

    ctx.onDispose(() => {
      for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
        window.removeEventListener(type, clearSuppress, true)
      }

      // Restore only if no later plugin wrapped on top of us.
      if (HTMLElement.prototype.focus === focus) {
        HTMLElement.prototype.focus = origFocus
      }

      if (Selection.prototype.addRange === addRange) {
        Selection.prototype.addRange = origAddRange
      }
    })
  }
}
