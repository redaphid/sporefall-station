// The name of the button that does Use in the hands that are playing, for the
// world tag. Nothing on a touch screen: the USE button is under the thumb, and
// says the same words as the tag.

import type { CoopDebugPad } from './gamepadCoop'
import { keyName } from './keyNames'
import { buttonName, getButtonMap } from './remap'
import { sticksVisible, type StickVisibilityState, type TouchCaps } from './stickVisibility'

/** For everybody beside the player this screen follows: they hold a controller each. */
export const padUseKey = (): string | undefined => {
  const [bound] = getButtonMap().interact
  return bound === undefined ? undefined : buttonName(bound)
}

/** What has buttons without a name on them. */
export type HeldWith = 'keys' | 'pad'

/** What the player this screen follows (`slot`) presses buttons on, or nothing on a
 * touch screen. A second pad on the couch plays somebody else, and its buttons are no
 * help to this one. */
export const buttonsOf = (vis: StickVisibilityState, caps: TouchCaps, pads: readonly Pick<CoopDebugPad, 'slot'>[], slot: number | undefined): HeldWith | undefined => {
  if (sticksVisible(vis, caps)) return undefined
  return vis.lastActor === 'pad' && pads.some((p) => p.slot !== null && p.slot === slot) ? 'pad' : 'keys'
}

/** All that the game is played with here, thumbs aside: somebody at the keys, somebody
 * with a controller, or both on one sofa. A phone has no keys to speak of, whoever
 * plugs a controller into it. */
export const heldWith = (vis: StickVisibilityState, caps: TouchCaps, pads: readonly Pick<CoopDebugPad, 'slot'>[], slot: number | undefined): HeldWith[] => [
  ...(!caps.coarsePrimary && buttonsOf(vis, caps, pads, slot) === 'keys' ? (['keys'] as const) : []),
  ...(pads.some((p) => p.slot !== null) ? (['pad'] as const) : []),
]

export const useKey = (...hands: Parameters<typeof buttonsOf>): string | undefined => {
  const on = buttonsOf(...hands)
  return on === 'keys' ? keyName('E') : on && padUseKey()
}

/** The button that pays for another three cards: the special, where the grenade is. */
export const dealButton = (on: HeldWith): string | undefined => {
  if (on === 'keys') return 'SHIFT'
  const [bound] = getButtonMap().special
  return bound === undefined ? undefined : buttonName(bound)
}

/** The button on a controller that takes a card: fire, or Use where fire has none. */
export const takeButton = (): string => {
  const { attack, interact } = getButtonMap()
  const [bound] = [...attack, ...interact]
  return bound === undefined ? 'fire' : buttonName(bound)
}
