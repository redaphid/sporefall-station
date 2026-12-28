// Odile holds the left, Bram the right, and Bram's controller holds one per cent. Then
// it says goodnight, and on the television he stands there, being very brave.
//
// So a run that can be paused is, when a controller somebody was playing with goes dark,
// and the pause card says whose it was. It is said once: whoever goes on without them,
// or with a thumb on the glass, is not asked again for the same one.

import type { DarkSeat } from '../input/lostSeats'
import { SIM_RATE } from '../game/types'

/** One that has lain untouched for longer than this was not in anybody's hands. They
 * put themselves to sleep, and that is no reason to stop somebody else's fight. */
export const FORGOTTEN = 120 * SIM_RATE

export interface PadWord {
  slot: number
  /** False: it is back. */
  off: boolean
}

export interface ControllerWatch {
  /** Every frame. `alive`: the players still in the run. `up`: the pause card is up. */
  frame(dark: readonly DarkSeat[], alive: ReadonlySet<number>, up: boolean): void
  /** Whose controllers this card is about, in the order they sit in. */
  readonly words: readonly PadWord[]
  /** Asked by the card before it looks at the controllers: which sight of it this is, 0
   * when it has nothing to say of them. Another one goes dark, or one comes back, and
   * it is a new one, so that the button that woke it does not press Resume as well
   * (ui/restedHands.ts). */
  visit(): number
}

/** `pads`: the controllers there are at this very moment. */
export const watchControllers = (pads: () => string, pause: () => void): ControllerWatch => {
  let told = 0
  let visits = 0
  let seen = ''
  let words: PadWord[] = []
  return {
    frame(dark, alive, up) {
      if (!up) words = []
      const fresh = dark.filter((s) => s.loss > told && alive.has(s.slot) && (up || s.idle < FORGOTTEN))
      told = Math.max(told, ...dark.map((s) => s.loss))
      words = words.map((w) => ({ ...w, off: dark.some((s) => s.slot === w.slot) }))
      if (fresh.length === 0) return
      const slots = new Set(fresh.map((s) => s.slot))
      words = [...words.filter((w) => !slots.has(w.slot)), ...[...slots].map((slot) => ({ slot, off: true }))].sort((a, b) => a.slot - b.slot)
      visits++
      seen = pads()
      if (!up) pause()
    },
    get words() {
      return words
    },
    visit() {
      if (words.length === 0) return 0
      const now = pads()
      if (now !== seen) visits++
      seen = now
      return visits
    },
  }
}

/** What the card says under its title. */
export interface CardLine {
  /** Whose, or nobody by name: with one player on the screen there is none to tell apart. */
  who: number[]
  text: string
  /** What to do about it, on a line of its own. '' when there is nothing to do. */
  hint: string
}

/** "P2: controller off", "P1 and P2: controllers off", or alone "Controller off". Those
 * still out come first; once the last is back, it says so. Always two lines: the buttons
 * under it must not move while somebody reaches for one. */
export const controllerLine = (words: readonly PadWord[], alone: boolean): CardLine | null => {
  if (words.length === 0) return null
  const off = words.filter((w) => w.off)
  const about = off.length > 0 ? off : words
  const many = about.length > 1
  const text = `${alone ? 'Controller' : 'controller'}${many ? 's' : ''} ${off.length > 0 ? 'off' : 'back'}`
  return { who: alone ? [] : about.map((w) => w.slot), text, hint: off.length > 0 ? `Press any button on ${many ? 'them' : 'it'}` : 'Ready when you are' }
}
