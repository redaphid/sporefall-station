// "Is this thing even on?"
//
// Four rivets in, and the big one has not so much as looked up. The shots are seen to
// skid off it (render/plates.ts), and once on this device it is said in words, with
// what does get through. After that they know, or they have been told.

import { shelf } from '../app/shelf'
import { firesBite } from '../render/plates'

/** So many of your own shots, this close together, and it is worth a word. */
export const AFTER = 4
export const WITHIN_TICKS = 300
/** Long enough to read, then told. */
export const READ_TICKS = 75
export const STAY_TICKS = 210
/** With the last skid this long ago the fight is over, and the word is late. */
const FRESH_TICKS = 90

export const platesWords = (archetype: string | undefined): string =>
  `Bullets skid off its plates.${archetype && firesBite(archetype) ? ' Fire bites' : ''}`

export interface PlatesMoment {
  tick: number
  /** Your own shots that have been seen to skid, ever; and off whom, last. */
  times: number
  archetype?: string
  /** On your feet, no cards, nobody down, no news on the screen and no other line up. */
  free: boolean
  /** What this answered with last time did find room on the screen. */
  shown: boolean
}

/** Answers with the words, while they are to stand there. */
export const createPlatesWord = (told: boolean, save: () => void): ((m: PlatesMoment) => string | undefined) => {
  let seen: number | undefined
  let was = -1
  let recent: number[] = []
  let saying: { words: string; since: number; read: number } | undefined
  return ({ tick, times, archetype, free, shown }) => {
    if (told && !saying) return undefined
    // A new run, or the first look: what happened before does not count.
    if (seen === undefined || tick < was || times < seen) {
      recent = []
      saying = undefined
      seen = times
    }
    const passed = was < 0 || tick < was ? 0 : tick - was
    was = tick
    for (; seen < times; seen++) recent.push(tick)
    recent = recent.filter((t) => tick - t < WITHIN_TICKS)
    if (!free) return (saying = undefined)
    if (saying) {
      if (shown) saying.read += passed
      if (!told && saying.read >= READ_TICKS) {
        told = true
        save()
      }
      if (tick - saying.since < STAY_TICKS) return saying.words
      saying = undefined
      recent = []
      return undefined
    }
    if (recent.length < AFTER || tick - recent[recent.length - 1] > FRESH_TICKS) return undefined
    saying = { words: platesWords(archetype), since: tick, read: 0 }
    return saying.words
  }
}

const STORAGE_KEY = 'sporefall.plates'

export const platesTold = (): boolean => {
  try {
    return shelf()?.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export const savePlatesTold = (): void => {
  try {
    shelf()?.setItem(STORAGE_KEY, '1')
  } catch {
    // Private mode, quota: they will hear it again next time.
  }
}
