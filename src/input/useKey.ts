// The name of the button that does Use in the hands that are playing, for the
// world tag. Nothing on a touch screen: the USE button is under the thumb, and
// says the same words as the tag.

import type { CoopDebugPad } from './gamepadCoop'
import { buttonName, getButtonMap } from './remap'
import { sticksVisible, type StickVisibilityState, type TouchCaps } from './stickVisibility'

/** For everybody beside the player this screen follows: they hold a controller each. */
export const padUseKey = (): string | undefined => {
  const [bound] = getButtonMap().interact
  return bound === undefined ? undefined : buttonName(bound)
}

/** `slot`: the player this screen follows. A second pad on the couch plays
 * somebody else, and its buttons are no help to this one. */
export const useKey = (vis: StickVisibilityState, caps: TouchCaps, pads: readonly Pick<CoopDebugPad, 'slot'>[], slot: number | undefined): string | undefined => {
  if (sticksVisible(vis, caps)) return undefined
  if (vis.lastActor !== 'pad' || !pads.some((p) => p.slot !== null && p.slot === slot)) return 'E'
  return padUseKey()
}

/** The button on a controller that takes a card: fire, or Use where fire has none. */
export const takeButton = (): string => {
  const { attack, interact } = getButtonMap()
  const [bound] = [...attack, ...interact]
  return bound === undefined ? 'fire' : buttonName(bound)
}
