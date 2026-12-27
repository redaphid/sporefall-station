// The button that closed the pause has done its work.
//
// Bram stops the station to look for the crisps, comes back, and presses A on Resume.
// The station hears an A. If he was standing in front of three cards, that was a choice;
// if he was standing in front of a frog with a till, that was a sale. So whatever goes
// down while the menu is up is spent, until it is let go and pressed again.
//
// Before anything is recorded or simulated, so a replay has what the station heard.

import { emptyInput, type InputCmd } from '../game/types'
import type { InputSource } from './input'

const BUTTONS = ['attack', 'interact', 'special', 'throwItem', 'roll'] as const
type Button = (typeof BUTTONS)[number]

/** Once a tick for every player, also while the menu is up: their command, without the
 * presses that were meant for it. A trigger held since before the menu goes on firing. */
export const createSpentPresses = (): ((slot: number, cmd: InputCmd, menu: boolean) => InputCmd) => {
  const hands = new Map<number, { menu: boolean; down: Map<Button, boolean> }>()
  return (slot, cmd, menu) => {
    let hand = hands.get(slot)
    if (!hand) hands.set(slot, (hand = { menu, down: new Map() }))
    // The menu may have seen the press, and closed on it, before the first tick that can.
    const counts = !menu && !hand.menu
    hand.menu = menu
    let left = cmd
    for (const button of BUTTONS) {
      if (!cmd[button]) hand.down.delete(button)
      else if (!hand.down.has(button)) hand.down.set(button, counts)
      if (hand.down.get(button) === false) left = { ...left, [button]: false }
    }
    return left
  }
}

/** A menu over a station that cannot stop, because friends are in it: whoever has it open
 * stands still, and the press that closes it does nothing else. */
export const withMenu = (input: InputSource, open: () => boolean): InputSource => {
  const spend = createSpentPresses()
  return {
    sample: () => {
      const cmd = spend(0, input.sample(), open()) // still drained, so edges pressed in the menu do not fire after it
      return open() ? emptyInput() : cmd
    },
  }
}
