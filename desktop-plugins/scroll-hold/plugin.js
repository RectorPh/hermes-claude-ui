// Scroll hold: when you scroll up in a chat, the transcript stays where you put it.
// New assistant output no longer pulls the view down. The core "jump to latest" pill
// still shows (with the count of new messages). Scroll back to the bottom yourself,
// or click the pill, to follow the stream again.
//
// Why a plugin: the transcript uses use-stick-to-bottom. Its wheel escape never fires
// because the viewport computes `overflow: hidden auto` (the library checks for
// exactly "auto"/"scroll"), and its scroll escape is skipped while the content
// resizes (every streamed token). So a scroll-up during a reply gets snapped back.
//
// How: each thread viewport gets an own `scrollTop` setter. While a hold is on,
// programmatic writes that aim at the bottom are dropped. A one-shot escape tells
// the library to stop its follow loop, so no rAF loop spins in the background.
// Remove this folder, or turn the plugin off in Settings -> Plugins, to undo.

const ID = 'scroll-hold'
const VIEWPORT = '[data-slot="aui_thread-viewport"]'
const JUMP_BUTTON = '.thread-jump-button'
// Within this many px of the bottom counts as "back at the bottom" (releases the hold).
const RELEASE_PX = 24
// A programmatic write that lands within this many px of the bottom is a follow write.
const BOTTOM_SLACK_PX = 4
// A user gesture (key, pointer, wheel) owns writes that happen this soon after it.
const INTENT_MS = 400
const ESCAPE_THROTTLE_MS = 200
const DEBUG = false

const native = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
const log = (...args) => DEBUG && console.debug('[scroll-hold]', ...args)

const fromBottom = el => Math.max(0, el.scrollHeight - native.get.call(el) - el.clientHeight)

function overlaps(a, b) {
  const r1 = a.getBoundingClientRect()
  const r2 = b.getBoundingClientRect()

  return r1.left < r2.right && r2.left < r1.right && r1.top < r2.bottom && r2.top < r1.bottom
}

export default {
  id: ID,
  name: 'Scroll hold',
  description: 'Stops auto-scroll to the bottom while you read older messages. The jump pill still shows new messages.',
  register(ctx) {
    const guarded = new Set()
    let lastIntent = 0
    const userIntentActive = () => performance.now() - lastIntent < INTENT_MS

    // Tell use-stick-to-bottom "the user scrolled up". Its wheel handler needs the
    // viewport to compute `overflow: auto`; set that for the synchronous dispatch only
    // (no frame paints in between, so nothing visible changes).
    function escapeLibrary(el, st) {
      const now = performance.now()

      if (now - st.lastEscape < ESCAPE_THROTTLE_MS) {
        return
      }

      st.lastEscape = now
      const prev = el.style.overflow
      el.style.overflow = 'auto'

      try {
        st.synthetic = true
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: false, cancelable: false }))
      } finally {
        st.synthetic = false
        el.style.overflow = prev
      }
    }

    function setHold(el, st, on, why) {
      if (st.hold === on) {
        return
      }

      st.hold = on
      el.toggleAttribute('data-scroll-hold', on)
      log(on ? 'hold' : 'release', why)

      if (on) {
        escapeLibrary(el, st)
      }
    }

    function guard(el) {
      if (el.__scrollHold) {
        return
      }

      const st = { hold: false, lastEscape: 0, lastTop: native.get.call(el), expect: null, synthetic: false }
      el.__scrollHold = st
      guarded.add(el)

      Object.defineProperty(el, 'scrollTop', {
        configurable: true,
        get() {
          return native.get.call(this)
        },
        set(value) {
          const cur = native.get.call(this)
          const max = this.scrollHeight - this.clientHeight
          const switching = this.hasAttribute('data-session-switching')

          if (st.hold && !switching && !userIntentActive() && value > cur + 1 && value >= max - BOTTOM_SLACK_PX) {
            log('blocked follow write', Math.round(value), 'from', Math.round(cur))
            escapeLibrary(this, st)

            return
          }

          st.expect = value
          native.set.call(this, value)
        }
      })

      const onWheel = event => {
        if (st.synthetic) {
          return
        }

        lastIntent = performance.now()

        if (event.deltaY < 0 && el.scrollHeight > el.clientHeight) {
          setHold(el, st, true, 'wheel up')
          // The library's own wheel escape cannot fire here (see header); do it for it.
          escapeLibrary(el, st)
        }
      }

      const onScroll = () => {
        const top = native.get.call(el)
        const prev = st.lastTop
        const programmatic = st.expect != null && Math.abs(top - st.expect) < 1.5
        st.lastTop = top
        st.expect = null

        if (el.hasAttribute('data-session-switching')) {
          return
        }

        const gap = fromBottom(el)

        if (top < prev - 0.5 && gap > RELEASE_PX && (!programmatic || userIntentActive())) {
          // Scrollbar drag, keyboard, or PageUp: the user moved up.
          setHold(el, st, true, 'scroll up')
        } else if (st.hold && top > prev + 0.5 && gap <= RELEASE_PX && (!programmatic || userIntentActive())) {
          setHold(el, st, false, 'user reached bottom')
          // Re-lock the follow through the core jump pill, the app's own path.
          clickJumpFor(el)
        }
      }

      el.addEventListener('wheel', onWheel, { passive: true, capture: true })
      el.addEventListener('scroll', onScroll, { passive: true })

      // A session switch hands positioning to the app. When it settles, take the
      // resulting position as the reading intent (a restored offset keeps the hold).
      const attrObserver = new MutationObserver(() => {
        if (!el.hasAttribute('data-session-switching')) {
          st.lastTop = native.get.call(el)
          setHold(el, st, fromBottom(el) > RELEASE_PX, 'switch settled')
        } else {
          setHold(el, st, false, 'switch started')
        }
      })

      attrObserver.observe(el, { attributes: true, attributeFilter: ['data-session-switching'] })

      st.dispose = () => {
        attrObserver.disconnect()
        el.removeEventListener('wheel', onWheel, { capture: true })
        el.removeEventListener('scroll', onScroll)
        el.removeAttribute('data-scroll-hold')
        delete el.scrollTop // falls back to Element.prototype
        delete el.__scrollHold
        guarded.delete(el)
      }
    }

    // The pill may already be hidden (the library reports "near bottom" within 70px)
    // while its follow flag is still off. A programmatic click() still reaches the
    // React handler, so use it either way.
    function clickJumpFor(el) {
      for (const button of document.querySelectorAll(JUMP_BUTTON)) {
        if (overlaps(button, el)) {
          button.click()

          return
        }
      }
    }

    // The jump pill is an explicit "take me down": release the hold before the
    // app's click handler runs (capture phase).
    const onDocClick = event => {
      const button = event.target instanceof Element ? event.target.closest(JUMP_BUTTON) : null

      if (!button) {
        return
      }

      lastIntent = performance.now()

      for (const el of guarded) {
        if (el.__scrollHold && overlaps(button, el)) {
          setHold(el, el.__scrollHold, false, 'jump pill')
        }
      }
    }

    const onKey = event => {
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) {
        lastIntent = performance.now()
      }
    }

    const onPointer = event => {
      // Scrollbar drags start on the viewport itself.
      if (event.target instanceof Element && event.target.matches(VIEWPORT)) {
        lastIntent = performance.now()
      }
    }

    const scan = root => {
      if (!(root instanceof Element)) {
        return
      }

      if (root.matches(VIEWPORT)) {
        guard(root)
      }

      root.querySelectorAll(VIEWPORT).forEach(guard)
    }

    const sweep = () => {
      for (const el of [...guarded]) {
        if (!el.isConnected) {
          el.__scrollHold?.dispose()
        }
      }
    }

    const domObserver = new MutationObserver(records => {
      let removed = false

      for (const record of records) {
        record.addedNodes.forEach(scan)
        removed ||= record.removedNodes.length > 0
      }

      if (removed) {
        sweep()
      }
    })

    domObserver.observe(document.body, { childList: true, subtree: true })
    scan(document.body)
    document.addEventListener('click', onDocClick, true)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)

    ctx.onDispose(() => {
      domObserver.disconnect()
      document.removeEventListener('click', onDocClick, true)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)

      for (const el of [...guarded]) {
        el.__scrollHold?.dispose()
      }
    })
  }
}
