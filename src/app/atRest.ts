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

const padStirs = (): boolean =>
  (navigator.getGamepads?.() ?? []).some((pad) => pad && (pad.buttons.some((b) => b.pressed) || pad.axes.some((a) => Math.abs(a) > 0.3)))

/** Every frame of a run. `paused`: it stands still, and nobody else is in it. `over`: it
 * has ended, and nobody else plays on. */
export type Rest = (paused: boolean, over: boolean, dt: number) => void

/** Holds the screen lit for a run, and lets go of it while one lies about unplayed.
 * `calm`: nothing in the picture moves, so it need not be drawn sixty times a second. */
export const createRest = (calm: (yes: boolean) => void, hold: () => WakeLockHandle = keepScreenAwake): Rest => {
  let light: WakeLockHandle | undefined = hold()
  let still = 0
  let slow = false
  const stir = (): void => {
    still = 0
  }
  for (const type of HANDS) window.addEventListener(type, stir, { capture: true, passive: true })
  document.addEventListener('visibilitychange', stir)
  return (paused, over, dt) => {
    still = (paused || over) && !padStirs() ? still + dt : 0
    // Behind the last card the fog still drifts.
    const rests = paused && still >= CALM_S
    if (rests !== slow) calm((slow = rests))
    if (still >= LEFT_S) {
      light?.release()
      light = undefined
    } else light ??= hold()
  }
}
