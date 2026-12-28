// The mouse: it aims where it points, and its left button is the trigger.
//
// It aims only while it was the last thing to move. A thumb on the glass takes the
// aim away, and the next nudge of the mouse takes it back. A pen is a thumb: it has
// no trigger to lean on. A controller is another matter: once this player has joined
// with one, the gun listens to it alone (mergeCmd.ts), so until it is unplugged the
// mouse has no aim, no trigger and no ring to promise a shot that would go elsewhere.
//
// A trigger is easy to leave pulled: the window goes to the back, a menu opens,
// a hand of cards comes up under the pointer. Any of those lets go of it, and it
// has to be pulled again; a press that began on a button or a card was never a
// shot. The right button, or Ctrl and a click on a Mac, asks what something is
// (ui/overlay.ts).

import { isUiChrome } from '../ui/chrome'
import { toStage } from '../ui/orientation'

export interface Point {
  x: number
  y: number
}

export interface Mouse {
  /** Where it points, in stage pixels, while it is what aims. */
  at(): Point | undefined
  /** The same, unless it is off the window or over something to press, where the
   * browser shows its own pointer. */
  sight(): Point | undefined
  /** Is the trigger down, or was it pulled and let go since the last look? */
  trigger(): boolean
  /** Moved or pressed since the last look? */
  stirred(): boolean
  /** Moved a moment ago, while their controller has the gun. The browser's own arrow
   * is all it has then, and the right button still asks who somebody is. */
  arrow(): boolean
  /** Once a frame. `free`: its player can shoot now, with nothing over the fight.
   * `pad`: that same player has joined with a controller. */
  frame(free: boolean, pad: boolean): void
}

const LEFT = 1
/** The arrow is gone again this many ms after the mouse was last moved. */
const ARROW_MS = 2000

/** On a Mac, Ctrl and a click is the right button. Elsewhere Ctrl is only a roll. */
const isMac = (): boolean => /Mac/.test(navigator.platform)

export const createMouse = (mac = isMac()): Mouse => {
  let pos: Point | undefined
  let seen = { x: 0, y: 0 }
  let aims = false
  /** Over something to press. */
  let covered = false
  /** Off the window. */
  let away = false
  let free = false
  /** Their own controller has the gun. */
  let pad = false
  let shaken = -Infinity
  let stirred = false
  /** The left button, as last heard. While another button is down, a press of this
   * one comes as a move and not as a press. */
  let left = false
  let held = false
  let pulled = false
  const letGo = (): void => void (held = pulled = false)

  const hear = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'mouse') {
      if (ev.type !== 'pointerdown') return
      aims = false
      return letGo()
    }
    seen = { x: ev.clientX, y: ev.clientY }
    shaken = performance.now()
    pos = toStage(seen.x, seen.y)
    if (!pad) aims = stirred = true
    covered = isUiChrome(ev.target)
    away = false
    const was = left
    left = (ev.buttons & LEFT) !== 0
    if (!left) held = false
    else if (!was && free && !covered && !(mac && ev.ctrlKey)) held = pulled = true
  }
  // Heard on the way down, so that no button's own business can hide it.
  for (const type of ['pointermove', 'pointerdown', 'pointerup'] as const) window.addEventListener(type, hear, true)
  window.addEventListener('pointercancel', letGo)
  window.addEventListener('blur', letGo)
  document.addEventListener('visibilitychange', letGo)
  // Gone over the edge of the window. It still aims, from where it left.
  document.addEventListener('pointerout', (ev) => {
    if (ev.relatedTarget === null) away = true
  })

  return {
    at: () => (aims ? pos : undefined),
    sight: () => (aims && !covered && !away ? pos : undefined),
    trigger() {
      const fire = held || pulled
      pulled = false
      return fire
    },
    stirred() {
      const did = stirred
      stirred = false
      return did
    },
    arrow: () => pad && performance.now() - shaken < ARROW_MS,
    frame(can, theirPad) {
      const now = can && !theirPad
      // The card they clicked has gone from under a pointer that has not moved.
      if (now && !free && !away) covered = isUiChrome(document.elementFromPoint(seen.x, seen.y))
      free = now
      if (!free) letGo()
      pad = theirPad
      if (pad) aims = stirred = false
    },
  }
}
