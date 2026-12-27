// A steady picture: nothing shakes, stands still for a blow, ripples or bobs.
//
// For some people a shaking screen is not excitement but an hour on the sofa with
// their eyes shut, and they told their phone so long before they ever came aboard
// ("Reduce Motion" on an iPhone, "Remove animations" on Android, "Animation effects"
// on Windows). So the phone's word holds until the player gives their own.
//
// Presentation only: it never crosses the wire, and no rule reads it.

import type { GameSettings } from './settings'

const ASKED = '(prefers-reduced-motion: reduce)'

type Device = Pick<MediaQueryList, 'matches'> & Partial<Pick<MediaQueryList, 'addEventListener'>>

/** The phone's or computer's own setting. `matches` stays true to it while the game
 * runs, so it is asked for once and read as often as you like. */
export const deviceMotion = (): Device => (typeof matchMedia === 'undefined' ? undefined : matchMedia(ASKED)) ?? { matches: false }

/** What the player chose, or, as long as they never touched the switch, their device. */
export const isSteady = (s: Pick<GameSettings, 'steady'>, device: Device = deviceMotion()): boolean => s.steady ?? device.matches

/** For the page: `[data-steady]` on its root is what a stylesheet goes by. */
export const STEADY = 'data-steady'

/** Asked once a frame, so that it holds from the next one, whoever changed it. */
export const createSteady = (root: Element = document.documentElement, device: Device = deviceMotion()) => (s: Pick<GameSettings, 'steady'>): boolean => {
  const steady = isSteady(s, device)
  if (root.hasAttribute(STEADY) !== steady) root.toggleAttribute(STEADY, steady)
  return steady
}
