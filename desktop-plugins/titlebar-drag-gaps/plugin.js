// Invisible window-drag layer for the empty titlebar space.
//
// Problem: with the sidebar hidden, the chat tab strip moves into the titlebar
// band. Electron resolves `-webkit-app-region` from every element's UNCLIPPED
// box, so tabs scrolled out of the strip and transcript rows scrolled up under
// the header punch `no-drag` holes into the band. The empty space beside the
// traffic lights, the sidebar toggle and the strip tail then stops moving the
// window.
//
// Fix: transparent DOM strips over the empty gaps only. They do not use
// app-region at all. A press-and-drag on a strip moves the window with
// `window.moveTo` (Electron applies it to the BrowserWindow). The strips never
// cover a button, a tab or an input, so every control stays clickable.
//
// Turn the plugin off in Settings -> Plugins, or delete this folder, to undo.

const ROOT_ID = 'titlebar-drag-gaps'
const FALLBACK_BAND = 34
const MIN_GAP = 4
// Below Radix dialogs/popovers/tooltips (z-50), above the plain titlebar spacer.
const Z_INDEX = 40
// Pixels the pointer must travel before a press becomes a window move.
const DRAG_SLOP = 2

// Things in the band the user clicks. A strip must never cover these.
const INTERACTIVE = [
  '[data-titlebar-cluster]',
  '[data-panel-page-header]',
  '[role="tab"]',
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]'
].join(',')

function bandHeight() {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--titlebar-height'))

  return Number.isFinite(value) && value > 0 ? value : FALLBACK_BAND
}

// The part of `el` the user can actually see and hit inside the band, or null.
// Clips to scrolling ancestors (a tab scrolled out of the strip still reports
// its full box) and skips elements covered by another layer.
function hitRect(el, band) {
  const rect = el.getBoundingClientRect()

  if (rect.width <= 0 || rect.height <= 0 || rect.top >= band || rect.bottom <= 0) return null
  let left = rect.left
  let right = rect.right
  let top = Math.max(0, rect.top)
  let bottom = Math.min(band, rect.bottom)

  for (let node = el.parentElement, depth = 0; node && depth < 25; node = node.parentElement, depth++) {
    const style = getComputedStyle(node)

    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
      const clip = node.getBoundingClientRect()
      left = Math.max(left, clip.left)
      right = Math.min(right, clip.right)
      top = Math.max(top, clip.top)
      bottom = Math.min(bottom, clip.bottom)
    }
  }

  if (right - left < 1 || bottom - top < 1) return null
  const y = (top + bottom) / 2
  const visible = [left + 1, (left + right) / 2, right - 1].some(x => {
    const hit = document.elementFromPoint(x, y)

    return hit && !hit.closest(`#${ROOT_ID}`) && (hit === el || el.contains(hit) || hit.contains(el))
  })

  return visible ? { bottom, left, right, top } : null
}

// Free horizontal intervals of [from, to] after removing the occupied rects.
function freeIntervals(from, to, occupied) {
  const spans = occupied
    .filter(r => r.right > from && r.left < to)
    .map(r => [Math.max(from, r.left), Math.min(to, r.right)])
    .sort((a, b) => a[0] - b[0])
  const out = []
  let cursor = from

  for (const [l, r] of spans) {
    if (l - cursor >= MIN_GAP) out.push([cursor, l])
    cursor = Math.max(cursor, r)
  }

  if (to - cursor >= MIN_GAP) out.push([cursor, to])

  return out
}

function measure(root) {
  const cluster = document.querySelector('[data-titlebar-cluster="left"]')

  if (!cluster || !cluster.getBoundingClientRect().width) return []
  const band = bandHeight()
  // Hide our own strips so they do not shadow elementFromPoint.
  root.style.display = 'none'
  const occupied = []

  for (const el of document.querySelectorAll(INTERACTIVE)) {
    const rect = hitRect(el, band)

    if (rect) occupied.push(rect)
  }
  root.style.display = ''

  const clusterRect = cluster.getBoundingClientRect()
  const ranges = []

  // 1. Top-left: window edge -> first tab/page header right of the left
  //    cluster (traffic-light area + the gaps around the sidebar toggle).
  let leftEnd = Infinity

  for (const el of document.querySelectorAll('[data-zone-tabstrip], [data-panel-page-header]')) {
    const rect = el.getBoundingClientRect()

    if (rect.width > 0 && rect.top < band && rect.bottom > 0 && rect.left >= clusterRect.right - 1) {
      leftEnd = Math.min(leftEnd, rect.left)
    }
  }

  if (!Number.isFinite(leftEnd)) leftEnd = clusterRect.right + 12
  ranges.push(...freeIntervals(0, leftEnd, occupied))

  // 2. Empty tail of every tab strip in the band (the space after the last
  //    tab / "+" that the app meant as a drag handle).
  for (const strip of document.querySelectorAll('[data-zone-tabstrip]')) {
    const rect = strip.getBoundingClientRect()

    if (rect.width <= 0 || rect.top >= band || rect.bottom <= 0) continue
    ranges.push(...freeIntervals(rect.left, rect.right, occupied))
  }

  // 3. The app's own 48px drag handles (they lose to no-drag holes too).
  for (const handle of document.querySelectorAll('[data-window-drag-handle]')) {
    const rect = handle.getBoundingClientRect()

    if (rect.width <= 0 || rect.top >= band || rect.bottom <= 0) continue
    ranges.push(...freeIntervals(rect.left, rect.right, occupied))
  }

  // Merge overlaps, then map to band-height rectangles.
  ranges.sort((a, b) => a[0] - b[0])
  const merged = []

  for (const [l, r] of ranges) {
    const last = merged[merged.length - 1]

    if (last && l <= last[1] + 0.5) last[1] = Math.max(last[1], r)
    else merged.push([l, r])
  }

  return merged.map(([l, r]) => ({ height: band, left: l, top: 0, width: r - l }))
}

function sameZones(a, b) {
  return (
    a.length === b.length &&
    a.every(
      (z, i) =>
        Math.abs(z.left - b[i].left) < 0.5 &&
        Math.abs(z.width - b[i].width) < 0.5 &&
        Math.abs(z.height - b[i].height) < 0.5
    )
  )
}

function isFullscreen() {
  return Boolean(document.fullscreenElement) || (window.outerWidth >= screen.width && window.outerHeight >= screen.height)
}

// Press-and-drag on a strip moves the BrowserWindow.
//
// Grab-offset model: keep the pressed point of the strip under the cursor.
// Each pointermove measures how far the cursor is from that point (client
// coordinates, which the browser computes against the REAL window frame) and
// moves the window by that error. Event screenX/movementX are unusable here:
// Chromium derives them from the window origin it already moved, so they
// double-count the motion.
// Set in register(): re-measure the strips on the next frame.
let onStale = null

// The control under a point, looking through our own strips.
function controlUnder(x, y) {
  const root = document.getElementById(ROOT_ID)

  if (!root) return null
  const prev = root.style.display
  root.style.display = 'none'
  const hit = document.elementFromPoint(x, y)
  root.style.display = prev

  return hit?.closest(INTERACTIVE) ?? null
}

function attachDrag(el) {
  let drag = null
  let frame = 0

  // A tab or button can appear under a strip without a size change the
  // ResizeObserver sees (a new tab in a fixed-width strip). The pointer always
  // hovers before it presses, so check on hover: go inert over a control and
  // re-measure.
  const checkHover = event => {
    if (drag) return

    if (controlUnder(event.clientX, event.clientY)) {
      el.style.pointerEvents = 'none'
      onStale?.()
    }
  }

  el.addEventListener('pointerenter', checkHover)
  el.addEventListener('pointermove', checkHover)

  const zoom = () => {
    const ratio = window.outerWidth / window.innerWidth

    return Number.isFinite(ratio) && ratio > 0.25 && ratio < 4 ? ratio : 1
  }

  const step = () => {
    frame = 0

    if (!drag || !drag.last) return
    const z = zoom()
    const dx = Math.round((drag.last.x - drag.grabX) * z)
    const dy = Math.round((drag.last.y - drag.grabY) * z)

    if (!dx && !dy) return
    // The next event reports client coords against the moved frame.
    drag.last = null
    window.moveBy(dx, dy)
  }

  el.addEventListener('pointerdown', event => {
    if (event.button !== 0 || isFullscreen()) return
    // Stale strip over a control (layout changed without a re-measure): hand
    // the press to the control instead of eating it.
    const under = controlUnder(event.clientX, event.clientY)

    if (under) {
      el.remove()
      onStale?.()
      under.click()

      return
    }
    event.preventDefault()
    el.setPointerCapture(event.pointerId)
    drag = { grabX: event.clientX, grabY: event.clientY, id: event.pointerId, last: null, moved: false }
  })

  el.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return

    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.grabX) < DRAG_SLOP && Math.abs(event.clientY - drag.grabY) < DRAG_SLOP) return
      drag.moved = true
    }

    drag.last = { x: event.clientX, y: event.clientY }

    if (!frame) frame = requestAnimationFrame(step)
  })

  const end = event => {
    if (!drag || event.pointerId !== drag.id) return

    if (frame) {
      cancelAnimationFrame(frame)
      step()
    }

    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId)
    drag = null
  }

  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
  el.addEventListener('lostpointercapture', end)
}

export default {
  id: 'titlebar-drag-gaps',
  name: 'Titlebar drag gaps',
  description: 'Lets you drag the window from the empty titlebar space, also when the sidebar is hidden.',
  register(ctx) {
    const root = document.createElement('div')
    root.id = ROOT_ID
    root.setAttribute('aria-hidden', 'true')
    root.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:${Z_INDEX}`
    document.body.appendChild(root)

    let current = []
    let frame = 0

    const SIZE_TARGETS = '[data-titlebar-cluster], [data-tree-group], [data-panel-header], [data-zone-tabstrip], [role="tablist"]'
    const sizes = new ResizeObserver(() => schedule())
    let observed = new Set()

    const rebind = () => {
      const next = new Set(document.querySelectorAll(SIZE_TARGETS))

      if (next.size === observed.size && [...next].every(el => observed.has(el))) return
      sizes.disconnect()
      for (const el of next) sizes.observe(el)
      observed = next
      watchTabs()
    }

    const render = () => {
      frame = 0
      rebind()
      const zones = measure(root)

      if (sameZones(zones, current)) return
      current = zones
      root.replaceChildren(
        ...zones.map(z => {
          const el = document.createElement('div')
          el.setAttribute('data-drag-gap', '')
          el.style.cssText = [
            'position:fixed',
            `left:${z.left}px`,
            `top:${z.top}px`,
            `width:${z.width}px`,
            `height:${z.height}px`,
            'background:transparent',
            'cursor:default',
            'touch-action:none',
            'user-select:none',
            // Keep native window drag out of the way: this strip drives the
            // move itself, so it must receive the pointer events.
            '-webkit-app-region:no-drag'
          ].join(';')
          attachDrag(el)

          return el
        })
      )
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(render)
    }

    // A stale strip forces a rebuild even when the zones compare equal.
    onStale = () => {
      current = []
      schedule()
    }

    // Tabs added or removed in a fixed-width strip do not resize anything the
    // ResizeObserver watches. Watch the strips' child lists only (no text, no
    // attributes), so streamed chat output never triggers a measure.
    const tabs = new MutationObserver(() => schedule())
    const watchTabs = () => {
      tabs.disconnect()

      for (const el of document.querySelectorAll('[data-zone-tabstrip], [role="tablist"]')) {
        tabs.observe(el, { childList: true, subtree: true })
      }
    }

    // Measure on LAYOUT changes only (sidebar toggle, splits, tab changes,
    // window resize). No subtree MutationObserver: streamed chat text would
    // re-run the measure every frame and cost battery.
    const onScroll = event => {
      if (event.target instanceof Element && event.target.matches('[role="tablist"]')) schedule()
    }

    // While the user drags something else (a tab, a pane, a file), let the
    // pointer see through the strips: drop targets such as the tab strip are
    // found with elementFromPoint and must not hit our layer.
    const onForeignDown = event => {
      if (!(event.target instanceof Element) || !event.target.closest(`#${ROOT_ID}`)) root.style.pointerEvents = 'none'
    }
    const onAnyUp = () => {
      root.style.pointerEvents = ''
    }

    window.addEventListener('resize', schedule)
    window.addEventListener('hermes:titlebar-chrome-changed', schedule)
    document.addEventListener('scroll', onScroll, true)
    document.addEventListener('pointerdown', onForeignDown, true)
    window.addEventListener('pointerup', onAnyUp, true)
    window.addEventListener('pointercancel', onAnyUp, true)
    window.addEventListener('dragend', onAnyUp, true)
    window.addEventListener('blur', onAnyUp)
    schedule()

    ctx.onDispose(() => {
      if (frame) cancelAnimationFrame(frame)
      sizes.disconnect()
      tabs.disconnect()
      onStale = null
      window.removeEventListener('resize', schedule)
      window.removeEventListener('hermes:titlebar-chrome-changed', schedule)
      document.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('pointerdown', onForeignDown, true)
      window.removeEventListener('pointerup', onAnyUp, true)
      window.removeEventListener('pointercancel', onAnyUp, true)
      window.removeEventListener('dragend', onAnyUp, true)
      window.removeEventListener('blur', onAnyUp)
      root.remove()
    })
  }
}