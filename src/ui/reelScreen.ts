// The last seconds, on the glass: a strip of film along the foot of the picture, and
// a ring with a name round whoever it was. Everything else steps aside while it runs,
// as it stood, and stands there again when it is over.
//
// Any press ends it. That press is spent: the buttons of the last screen are right
// under the thumb that made it.

import type { PadLike } from './gamepadMenu'
import { isWayOut } from './wayOut'

export const SEE_AGAIN = '▶ See it again'
/** On #ui while a film runs: only what is marked to show stays (REEL_SHOWS). */
export const REELING = 'data-reeling'
export const REEL_SHOWS = 'data-reel-shows'

/** A second tap so soon after the first is the first: some people press everything twice.
 * Told by when the finger came down (`timeStamp`), which on a slow phone is well before
 * anybody here hears of it: it is threading the film. */
const TWICE_MS = 350
/** The click comes right behind the finger. It is let fall on the film, and not on the
 * button that is under it when the film is gone. */
const CLICK_MS = 80

const HOLES = 'repeating-linear-gradient(90deg, transparent 0 9px, #e9e2d0 9px 17px, transparent 17px 26px)'
const CSS = `
[${REELING}] > :not([${REEL_SHOWS}]) { display: none !important }
[data-role=reel] { position:absolute; inset:0; z-index:90; cursor:pointer; touch-action:none; pointer-events:auto; overflow:hidden }
[data-role=reel-strip] { position:absolute; left:0; right:0; bottom:0; height:46px; background:#0b0c11;
  background-image:${HOLES},${HOLES}; background-size:auto 6px; background-repeat:repeat-x; background-position:0 4px,0 calc(100% - 4px);
  display:flex; align-items:center; justify-content:space-between; gap:14px; box-sizing:border-box;
  padding:0 calc(var(--sf-safe-right, 0px) + 16px) 0 calc(var(--sf-safe-left, 0px) + 16px);
  color:#f4efe0; font:700 14px/1 system-ui; white-space:nowrap }
[data-role=reel-strip] > :last-child { color:#ffd76a }
[data-role=reel-ring] { position:absolute; left:0; top:0; box-sizing:border-box; border:3px solid #ffd76a; border-radius:50%; box-shadow:0 0 0 2px #0009, inset 0 0 0 2px #0009; pointer-events:none }
[data-role=reel-name] { position:absolute; left:0; top:0; padding:4px 9px; border-radius:7px; background:#0b0c11e6; color:#ffd76a; font:800 15px/1.1 system-ui; white-space:nowrap; pointer-events:none }
`

export interface ReelFrame {
  /** Seconds to go, as the station counts them. */
  left: number
  /** Round whoever did it, once it is their turn: the middle, and how far out. */
  culprit?: { x: number; y: number; size: number }
}

export interface ReelScreen {
  readonly running: boolean
  /** `name` goes with the ring; `whose` end it is, where there was more than one of you.
   * The first press calls `stop`, which is to `end` it. */
  start(name: string, stop: () => void, whose?: string): void
  frame(f: ReelFrame): void
  end(): void
}

const heldDown = (pads: readonly (PadLike | null)[]): Set<string> =>
  new Set(pads.flatMap((p, i) => (p ? p.buttons.flatMap((b, j) => (b.pressed ? [`${i}:${j}`] : [])) : [])))

export const createReelScreen = (
  mount: HTMLElement,
  pads: () => readonly (PadLike | null)[] = () => navigator.getGamepads?.() ?? [],
): ReelScreen => {
  mount.appendChild(document.createElement('style')).textContent = CSS
  const el = isWayOut(document.createElement('div'))
  el.dataset.role = 'reel'
  el.setAttribute(REEL_SHOWS, '')
  const [ring, name, strip] = ['ring', 'name', 'strip'].map((part) => {
    const div = el.appendChild(document.createElement('div'))
    div.dataset.role = `reel-${part}`
    return div
  })
  const [says, how] = [document.createElement('span'), document.createElement('span')]
  strip.append(says, how)
  how.textContent = 'Press anything to go back'

  let end = 'the end'
  let onStop: (() => void) | undefined
  let held = new Set<string>()
  const stop = (): void => onStop?.()
  // A key that is still down from before is not a press, and neither is its repeat. That
  // one has been let go of is for the game to hear, or it would walk on by itself.
  const key = (ev: KeyboardEvent): void => {
    ev.preventDefault()
    ev.stopImmediatePropagation()
    if (!ev.repeat) stop()
  }
  // Up again, and not the click: a finger that slides or rests makes none, and neither
  // do two of the mouse's three buttons.
  let since = 0
  const down = new Set<number>()
  let click: ReturnType<typeof setTimeout> | undefined
  el.addEventListener('pointerdown', (ev) => {
    if (ev.timeStamp - since >= TWICE_MS) down.add(ev.pointerId)
  })
  el.addEventListener('pointerup', (ev) => {
    if (down.delete(ev.pointerId)) click ??= setTimeout(stop, CLICK_MS)
  })
  el.addEventListener('pointercancel', (ev) => void down.delete(ev.pointerId))
  // Pressed by something that has no finger: a screen reader, a switch.
  el.addEventListener('click', (ev) => {
    if (ev.detail === 0) stop()
  })
  el.addEventListener('contextmenu', (ev) => ev.preventDefault())
  // Not into the sticks behind it, which would take the finger for a walk.
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown'] as const) el.addEventListener(type, (ev) => ev.stopPropagation())

  return {
    get running() {
      return el.isConnected
    },
    start(who, stopIt, whose) {
      name.textContent = who
      end = whose ? `the end of ${whose}` : 'the end'
      onStop = stopIt
      since = performance.now()
      held = heldDown(pads())
      ring.style.display = name.style.display = 'none'
      mount.appendChild(el)
      mount.setAttribute(REELING, '')
      window.addEventListener('keydown', key, true)
    },
    frame({ left, culprit }) {
      const words = left > 0 ? `▶ ${Math.ceil(left)} s to ${end}` : '■ That was it'
      if (says.textContent !== words) says.textContent = words
      ring.style.display = name.style.display = culprit ? '' : 'none'
      if (culprit) {
        const { size } = culprit
        const [w, h] = [mount.clientWidth, mount.clientHeight - strip.offsetHeight]
        ring.style.width = ring.style.height = `${2 * size}px`
        ring.style.transform = `translate(${culprit.x - size}px, ${culprit.y - size}px)`
        // Over the ring, or under it where there is no room; and never off the glass.
        const [nw, nh] = [name.offsetWidth, name.offsetHeight]
        const x = Math.max(6, Math.min(w - nw - 6, culprit.x - nw / 2))
        const over = culprit.y - size - nh - 6
        const y = Math.max(6, Math.min(h - nh - 6, over < 6 ? culprit.y + size + 6 : over))
        name.style.transform = `translate(${x}px, ${y}px)`
      }
      const now = heldDown(pads())
      const pressed = [...now].some((b) => !held.has(b))
      held = now
      if (pressed) stop()
    },
    end() {
      onStop = undefined
      clearTimeout(click)
      click = undefined
      down.clear()
      el.remove()
      mount.removeAttribute(REELING)
      window.removeEventListener('keydown', key, true)
    },
  }
}
