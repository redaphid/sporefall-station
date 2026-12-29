// "How far did you get?" "Four." "Same here, but mine had a bridge." So they had not been
// on the same station at all, and there was nothing to argue about. Now there is one a
// day that is the same for everybody, for as many tries as they like.
//
// The day makes the seed, and that is all there is to it: nobody is asked, nothing is
// sent, and the sim never hears what day it is. It is the date at Greenwich, or two
// friends either side of a line on the map would be on two stations. A phone whose clock
// is wrong plays another day's, and says which.

import { shelf } from '../app/shelf'
import { hashLabel, mulberry32 } from '../game/rng'
import type { DepthLog } from './deepest'

const DAY_MS = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const STORAGE_KEY = 'sporefall.today'
const NO_SUCH_FLOOR = 1000

/** `2026-12-29`. */
export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)

/** The station of that day. Never to be changed: it is what they have in common. */
export const seedOfDay = (day: string): number => (mulberry32(hashLabel(0, `today:${day}`)).next() * 0x1_0000_0000) >>> 0

/** Which day's station a run is on, if any: today's, or one begun before midnight, or
 * left lying for up to a week. A saved run need not say, its seed does. */
export const dayOfSeed = (seed: number, now: number): string | undefined => {
  for (let back = -1; back <= 7; back++) {
    const day = dayOf(now - back * DAY_MS)
    if (seedOfDay(day) === seed >>> 0) return day
  }
  return undefined
}

/** `29 December` */
export const dayWords = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`

export const stationWords = (day: string, now: number): string => (day === dayOf(now) ? "today's station" : `${dayWords(day)}'s station`)

const read = (): { day: string; floor: number } | undefined => {
  try {
    const { v, day, floor } = JSON.parse(shelf()?.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>
    return v === 1 && typeof day === 'string' && typeof floor === 'number' && Number.isInteger(floor) && floor >= 1 && floor < NO_SUCH_FLOOR ? { day, floor } : undefined
  } catch {
    return undefined // no storage, or not ours
  }
}

/** The deepest this phone has been on that day's station, or 0. */
export const bestOn = (day: string): number => {
  const kept = read()
  return kept?.day === day ? kept.floor : 0
}

/** One day is kept, and no list. Whoever plays on past midnight does not wipe what they
 * have since done on the new day's. */
export const keepBest = (day: string, floor: number, now: number): void => {
  const kept = read()
  if (kept && (kept.day === day ? kept.floor >= floor : kept.day === dayOf(now))) return
  try {
    shelf()?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, day, floor }))
  } catch {
    // No room. Then the menu will not say, and it never says anything wrong.
  }
}

/** The words under the button. */
export const todayLine = (day: string): string => {
  const best = bestOn(day)
  return best ? `${dayWords(day)}. Your best: floor ${best}` : `${dayWords(day)}. One map for everybody`
}

/** The log of depths (deepest.ts), which says on a day's station that it is one, and how
 * far down it this phone has been. What counts is what counts there. */
export const withToday = (log: DepthLog, seed: () => number, now: () => number = Date.now): DepthLog => {
  let run: number | undefined
  let day: string | undefined
  let best = 0
  return {
    see(view) {
      log.see(view)
      if (view.runEpoch !== run) {
        run = view.runEpoch
        // The day it is played for is settled here: midnight does not move them.
        const next = dayOfSeed(seed(), now())
        if (next !== day) best = next ? bestOn(next) : 0
        day = next
      }
      const here = view.standIn ?? view.self
      if (!day || !here || here.dead || view.mode === 'casual' || view.floor <= best) return
      best = view.floor
      keepBest(day, best, now())
    },
    nameOf: (floor) => (day && floor === 1 ? `FLOOR 1 — ${stationWords(day, now()).toUpperCase()}` : log.nameOf(floor)),
    epitaph: (floor) => (day && best ? `${stationWords(day, now())}, your best: floor ${best}` : log.epitaph(floor)),
  }
}
