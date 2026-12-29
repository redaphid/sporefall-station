// Noor paused in the second wing, put the phone on the kitchen table and went to eat. It
// lay there lit, drawing sixty pictures a second of a corridor in which nobody moved,
// until it was empty.

import { keepScreenAwake, type WakeLockHandle } from './wakeLock'

/** The last sparks have fallen, and no hand has stirred since. */
export const CALM_S = 2
/** Pictures a second of a station that stands still. A theme or a slider changed in the
 * settings still shows at once. */
export const CALM_FPS = 10
/** From here on the phone may go dark when it likes to, as it does with any other page. */
export const LEFT_S = 120

const HANDS = ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'] as const

/** Further than a tired stick wanders by itself. */
const FAR = 0.3

/** Looks at the controllers. `held`: something is pressed or pushed. `moved`: something
 * is held otherwise than when it last moved. A stick that has come to rest off its middle,
 * or a cushion on a button, is held for ever and does not move. */
const watchPads = (): (() => { held: boolean; moved: boolean }) => {
  let was: number[] = []
  return () => {
    const now = (navigator.getGamepads?.() ?? []).flatMap((pad) => (pad ? [...pad.buttons.map((b) => +b.pressed), ...pad.axes] : []))
    const moved = now.length !== was.length || now.some((v, i) => Math.abs(v - was[i]!) > FAR)
    if (moved) was = now
    return { held: now.some((v) => Math.abs(v) > FAR), moved }
  }
}

/** Every frame of a run. `paused`: it stands still, and nobody else is in it. `over`: it
 * has ended, and nobody else plays on. */
export type Rest = (paused: boolean, over: boolean, dt: number) => void

/** Holds the screen lit for a run, and lets go of it while one lies about unplayed.
 * `calm`: nothing in the picture moves, so it need not be drawn sixty times a second. */
export const createRest = (calm: (yes: boolean) => void, hold: () => WakeLockHandle = keepScreenAwake): Rest => {
  let light: WakeLockHandle | undefined = hold()
  const pads = watchPads()
  let still = 0 // since a hand was last on anything
  let left = 0 // since one last moved
  let slow = false
  const stir = (): void => {
    still = left = 0
  }
  for (const type of HANDS) window.addEventListener(type, stir, { capture: true, passive: true })
  document.addEventListener('visibilitychange', stir)
  return (paused, over, dt) => {
    const { held, moved } = pads()
    const waits = paused || over
    still = waits && !held && !moved ? still + dt : 0
    left = waits && !moved ? left + dt : 0
    // Behind the last card the fog still drifts.
    const rests = paused && still >= CALM_S
    if (rests !== slow) calm((slow = rests))
    if (left >= LEFT_S) {
      light?.release()
      light = undefined
    } else light ??= hold()
  }
}
