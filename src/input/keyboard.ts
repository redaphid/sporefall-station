import { emptyInput, type InputCmd } from '../game/types'
import { selectAim, type Aim } from './aim'
import type { InputSource } from './input'
import { readTheKeys } from './keyNames'

/** Space on a button presses the button. It is not a shot as well, nor a choice of card
 * when that button was the last thing over the cards. And in a field of letters every key
 * is a letter: the G of a name is no throw that waits for the run to begin. */
const pressesControl = ({ code, target }: KeyboardEvent): boolean =>
  target instanceof Element && (target.matches('input:not([type]), input[type="text"]') || (code === 'Space' && target.closest('button, select, input, textarea, a[href]') !== null))

/** What the game listens to. Left Ctrl is the roll, and with Ctrl held each of these is
 * the browser's as well: D keeps a bookmark, F looks for a word, and W, which walks up,
 * shuts the tab. */
const OURS = new Set([...'WASDEFGJKLQ'].map((k) => `Key${k}`).concat([...'123456'].map((n) => `Digit${n}`)))

/** WASD/arrows move, J/space attack, K/E interact, L/shift special, 1-6 equip
 * hotbar slot, Q/G throw, F/left-ctrl dodge-roll. The mouse shoots too: `trigger`
 * says whether its button is down (input/mouse.ts).
 *
 * `readPointerAim` (optional) supplies the MOUSE as a continuous aim device: a
 * unit vector from the player toward the cursor (see aim.pointerAim). When it
 * returns a deflected vector the bullet follows the cursor to ANY angle; when it
 * returns null/(0,0) — no mouse yet, or the cursor is on the player — aim falls
 * back to the 8-way WASD movement vector (the legacy behavior, and the reason
 * keyboard fire used to be 8-directional). Absent entirely (headless/tests), the
 * source behaves exactly as before.
 *
 * `inRun`: a run is being played, with nothing over it. Only then does a roll keep its
 * keys from the browser; on a pause card Ctrl and D is a bookmark again. */
export const createKeyboard = (
  readPointerAim?: () => Aim | null,
  trigger?: () => boolean,
  inRun: () => boolean = () => true,
): InputSource => {
  readTheKeys()
  const down = new Set<string>()
  let ctrl = false
  // Taps between samples must not be lost — accumulate edges.
  let attackEdge = false
  let interactEdge = false
  let specialEdge = false
  let throwEdge = false
  let rollEdge = false
  let hotbarEdge = -1
  let seq = 0

  window.addEventListener('keydown', (ev) => {
    ctrl = ev.ctrlKey
    // A key that is held says so again and again, and each time it is a shortcut.
    if (ctrl && OURS.has(ev.code) && inRun()) ev.preventDefault()
    if (ev.repeat || pressesControl(ev)) return
    down.add(ev.code)
    if (ev.code === 'KeyJ' || ev.code === 'Space') attackEdge = true
    if (ev.code === 'KeyK' || ev.code === 'KeyE') interactEdge = true
    if (ev.code === 'KeyL' || ev.code === 'ShiftLeft') specialEdge = true
    if (ev.code === 'KeyQ' || ev.code === 'KeyG') throwEdge = true
    if (ev.code === 'KeyF' || ev.code === 'ControlLeft') rollEdge = true
    if (ev.code.startsWith('Digit')) {
      const n = Number(ev.code.slice(5))
      if (n >= 1 && n <= 6) hotbarEdge = n - 1
    }
  })
  window.addEventListener('keyup', (ev) => {
    ctrl = ev.ctrlKey
    down.delete(ev.code)
  })
  const letGo = (): void => {
    down.clear()
    ctrl = false
  }
  window.addEventListener('blur', letGo)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') letGo()
  })
  // Full screen we have borrowed W (ui/fullscreenModel.ts), and Ctrl with it is a roll. In
  // an ordinary window the page never hears of the two: the tab just goes. The most it can
  // do there is have the browser ask, so it does, when Ctrl is down and there is something
  // to lose.
  window.addEventListener('beforeunload', (ev) => {
    if (!ctrl || !inRun()) return
    ev.preventDefault()
    ev.returnValue = true // for browsers that only look here
    letGo() // the question gets the keys, and nobody will tell us when they came up
  })

  return {
    sample(): InputCmd {
      const cmd = emptyInput()
      cmd.seq = seq++
      cmd.moveX = (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0) - (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0)
      cmd.moveY = (down.has('KeyS') || down.has('ArrowDown') ? 1 : 0) - (down.has('KeyW') || down.has('ArrowUp') ? 1 : 0)
      const click = trigger?.() ?? false // asked every time: it forgets a quick click once told
      cmd.attack = click || attackEdge || down.has('KeyJ') || down.has('Space')
      cmd.interact = interactEdge
      cmd.special = specialEdge || down.has('KeyL') || down.has('ShiftLeft')
      cmd.throwItem = throwEdge
      cmd.roll = rollEdge
      cmd.hotbar = hotbarEdge
      attackEdge = false
      interactEdge = false
      specialEdge = false
      throwEdge = false
      rollEdge = false
      hotbarEdge = -1
      // Mouse aim wins when the cursor is off the player (continuous heading);
      // otherwise selectAim falls back to the WASD move vector. Passing (0,0)
      // when no pointer is available reproduces the pre-mouse behavior exactly.
      const p = readPointerAim?.() ?? null
      const aim = selectAim(cmd.moveX, cmd.moveY, p?.x ?? 0, p?.y ?? 0)
      cmd.aimX = aim.x
      cmd.aimY = aim.y
      return cmd
    },
  }
}
