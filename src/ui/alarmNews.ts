// "Somebody told on you." The alarm goes up for what is heard, and far more often for
// what is seen: one warden at the end of a passage, looking the wrong way for you.
// The station always knew who it had it from. Now it says so. (They hear it through a
// wall, too. Then nobody saw anything, and it does not say that they did.)
//
// One line for each time the alarm rises, for the banner in screens.ts. A cut power
// grid is not here: whoever cut it is told below, with the hatch it opens
// (worldHintModel.ts).

import { seatOf, seatsHere, type Seated } from '../app/sofa'
import type { SimEvent } from '../game/types'
import { playerLabel } from '../render/playerIdentity'
import { ALARM_LAMPS, alarmLevel } from './alarmModel'

/** Who did it, for whoever reads this screen: one alone at it is "you", and everybody
 * else goes by name. Nobody we know of: a barrel, or a friend who has left. */
const doer = (view: Seated, id: number): string | undefined => {
  const who = [...seatsHere(view), ...view.entities].find((e) => e.id === id)
  if (!who?.playerCtl) return undefined
  return who.id === view.self?.id && seatsHere(view).length === 1 ? 'YOU' : playerLabel(seatOf(who))
}

/** Why the alarm rose just now, or undefined for any other event. */
export const alarmNews = (ev: SimEvent, view: Seated): string | undefined => {
  const why = reason(ev, view)
  return why && `ALARM ${alarmLevel((ev as { level?: unknown }).level)}/${ALARM_LAMPS} — ${why}`
}

/** A host newer than this may have more to tell than we have words for. */
const KNOWN: readonly string[] = ['warden', 'hatch']

const reason = (ev: SimEvent, view: Seated): string | undefined => {
  if (ev.type === 'alarmRaised') return ev.cause === 'gunfire' ? 'THE CREW HEARD GUNFIRE' : 'THE CREW SAW THE ATTACK'
  if (ev.type !== 'alarmBlame' || !KNOWN.includes(ev.cause)) return undefined
  const who = doer(view, ev.byId)
  if (ev.cause === 'hatch') return who ? `${who} FORCED A HATCH` : 'A HATCH WAS FORCED'
  return `${ev.wardens > 1 ? `${ev.wardens} WARDENS` : 'A WARDEN'} ${ev.sight ? 'SAW' : 'HEARD'} ${who ? `WHAT ${who} DID` : 'IT ALL'}`
}
