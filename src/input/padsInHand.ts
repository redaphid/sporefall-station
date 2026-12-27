// A controller on the table between two mugs says nothing. It is not proud. It has simply
// not been picked up for a while.
//
// Which of the seated controllers somebody is holding: those are the ones that may hum
// (render/padHaptics.ts).

import { SIM_RATE } from '../game/types'
import type { CoopDebugPad } from './gamepadCoop'

/** The motors of one controller, as the browser gives them. Many have none. */
export type Motor = Pick<GamepadHapticActuator, 'playEffect'> & Partial<Pick<GamepadHapticActuator, 'reset'>>

/** What is there to hum with, if anything. */
export const motorOf = (gp?: Partial<Pick<Gamepad, 'vibrationActuator'>> | null): Motor | null => {
  const motor: Motor | null | undefined = gp?.vibrationActuator
  return typeof motor?.playEffect === 'function' ? motor : null
}

/** A controller in somebody's hands. */
export interface PadInHand {
  /** The browser's own number for it. */
  pad: number
  /** Whose it is. */
  slot: number
  motor: Motor
}

/** Untouched for longer than this, it was put down. */
export const PUT_DOWN = 30 * SIM_RATE

/** `mine`: the player who also has the glass or the keys, and whether those move them right
 * now. Theirs hums for as long as it was the last thing they touched. */
export type InHand = (pads: readonly CoopDebugPad[], motors: readonly (Pick<Gamepad, 'vibrationActuator'> | null)[], mine: { slot?: number; busy: boolean }) => PadInHand[]

export const createInHand = (): InHand => {
  let elsewhere = false
  return (pads, motors, mine) => {
    const own = pads.filter((p) => p.slot !== null && p.slot === mine.slot)
    if (own.some((p) => p.rest === 0)) elsewhere = false
    else if (mine.busy) elsewhere = true
    return pads.flatMap(({ padIndex: pad, slot, rest = 0 }) => {
      const motor = motorOf(motors[pad])
      if (slot === null || !motor || rest >= PUT_DOWN || (elsewhere && slot === mine.slot)) return []
      return [{ pad, slot, motor }]
    })
  }
}
