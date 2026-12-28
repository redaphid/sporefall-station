import type { CoopSource } from '../app/hostSession'
import type { InputSource } from './input'
import { mergeCmd } from './mergeCmd'
import { createStartIsFree } from './spentPresses'

/**
 * Pads in a shared game (one phone each, host or friend). A phone plays one
 * player there, and only the host's word seats anyone, so no pad can sit a new
 * player down: whatever is plugged in plays the player this phone already has,
 * on top of its keyboard and touch. Pair with `createGamepadCoop(getPads, true)`.
 *
 * Start cannot pause a sim other phones share. It asks for this phone's menu, unless the
 * last screen is up (`last`), which has the button for itself.
 */
export const withSharedPads = (local: InputSource, pads: CoopSource, onStart: () => void, last = (): boolean => false): InputSource => {
  const startIsFree = createStartIsFree()
  return {
    sample: () => {
      const cmd = local.sample()
      const { inputs, pauses } = pads.sample()
      if (startIsFree(last()) && pauses.length > 0) onStart()
      return [...inputs.values()].reduce(mergeCmd, cmd)
    },
  }
}
