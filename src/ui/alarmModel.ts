// The station alarm as the HUD shows it: how many lamps are lit, and what lighting
// the rest costs. Pure, for alarmMark.ts. Only the CHANGES are announced elsewhere
// (the toast in screens.ts, and a raise from a blown seal, a cut power grid or a
// warden seeing an assault has no toast at all), so this is where a player who
// missed one reads where they stand.

import type { RenderView } from '../app/session'
import { LOCKDOWN_ALARM } from '../game/systems/alarm'

/** Lamps on the mark: the alarm tops out where the lockdown starts. */
export const ALARM_LAMPS = LOCKDOWN_ALARM

export interface AlarmMark {
  /** Lamps lit, 1..ALARM_LAMPS. */
  level: number
  /** What the unlit lamps cost, in two lines. Absent at the top: nothing is left to
   * raise, and the mission line says whether the bay is sealed. */
  cost?: string
}

/** A whole level in 0..ALARM_LAMPS from whatever the view carries. On a guest it
 * comes off the wire, so an older or broken host may send anything. */
export const alarmLevel = (raw: unknown): number =>
  typeof raw === 'number' && Number.isFinite(raw) ? Math.min(ALARM_LAMPS, Math.max(0, Math.floor(raw))) : 0

/**
 * The mark for this view, or undefined on a calm floor: level 0 has nothing to
 * say, and lamps that only show up lit are noticed when they do.
 *
 * The seal is the only cost of a level, so it is the only one named. The words count
 * alarms and blame nothing, because noise is only some of it: a power cut, a warden
 * seeing you hit someone, or the crew seeing you get hit raises it too. The finale
 * is the one way to the top that seals nothing; the game calls that a station alert.
 * Wardens are left out: behaviors.ts reads alarm 2 as warden hostility, but they
 * already attack on sight in a real run, so no player would see level 2 change them.
 */
export const alarmMark = (view: Pick<RenderView, 'alarm'>): AlarmMark | undefined => {
  const level = alarmLevel(view.alarm)
  if (level === 0) return undefined
  if (level === ALARM_LAMPS) return { level }
  const left = ALARM_LAMPS - level
  return { level, cost: `${left === 1 ? '1 more alarm seals' : `${left} more alarms seal`}\nthe Launch Bay` }
}
