// Has this pair of hands walked yet? Has it fired?
//
// The two touch sticks come up under a thumb and are not there before it, so
// somebody who has never held the game sees four round buttons and no way to walk.
// Of 200 runs left alone at the landing, 41 were over within the minute.
//
// Until each thing has been done for real, the screen shows how (firstSteps.ts).
// Done means the body crossed a tile, or the gun went off: a thumb that only
// touched the glass has learned nothing. Once done it is remembered on this device,
// for these hands: a phone that has taught thumbs still has to teach a keyboard.

import { shelf } from '../app/shelf'
import { sticksVisible, type StickVisibilityState, type TouchCaps } from '../input/stickVisibility'

export type Hands = 'thumbs' | 'keys'
export type Step = 'walk' | 'shoot'
/** What has been done, by whom. */
export type Done = Record<Hands, Record<Step, boolean>>

export const nothingDone = (): Done => ({ thumbs: { walk: false, shoot: false }, keys: { walk: false, shoot: false } })

/** This many ticks on the move with no thumb on the glass: somebody plugged a
 * keyboard into the phone. Fewer is only a thumb lifting between two looks. */
export const TYPING_TICKS = 12
/** A slow phone looks up seldom, but a long gap (a paused game) is no evidence. */
const since = (tick: number, was: number | undefined): number => (was === undefined || !(tick > was) ? 0 : Math.min(tick - was, 6))

export interface HandsFrame {
  tick: number
  vis: StickVisibilityState
  /** A finger came down on the screen. */
  touched: boolean
  /** The player is walking or firing, and no thumb is on that stick. */
  handsFree: boolean
}

/** Whose hands hold the game, for a hint they can use. A controller gets none: it
 * has its own way in (controllersOverlay.ts), and a wrong hint is worse than none. */
export const createHands = (caps: TouchCaps): ((f: HandsFrame) => Hands | undefined) => {
  let typed = 0
  let last: number | undefined
  return ({ tick, vis, touched, handsFree }) => {
    const pad = vis.lastActor === 'pad'
    if (touched || pad) typed = 0
    else if (typed < TYPING_TICKS) typed = handsFree ? typed + since(tick, last) : 0
    last = tick
    if (pad) return undefined
    return typed < TYPING_TICKS && sticksVisible(vis, caps) ? 'thumbs' : 'keys'
  }
}

/** One frame, as the screen saw it. */
export interface Glimpse {
  tick: number
  hands: Hands | undefined
  /** The player is on their feet and in the fight: no cards, no menu, not down. */
  playing: boolean
  /** Their own hands are pushing the walk control / the fire control right now. */
  walking: boolean
  firing: boolean
  /** Where the body stands, in tiles. */
  x: number
  y: number
  /** The gun's cooldown, which rises when it goes off. Undefined on a guest's
   * phone, where only the host knows. */
  cooldown?: number
}

/** How far is "walked", in tiles: more than a knock or a slide along a wall. */
export const A_FEW_STEPS = 1.5
/** A guest is not told that the gun went off: this many ticks on the trigger will do. */
export const TRIGGER_TICKS = 10
/** Further than this in one frame was a hatch or a new floor, not a walk. */
const LEAP = 0.9

export interface Lessons {
  readonly done: Done
  /** Watch one frame. True when something was done for the first time. */
  see(g: Glimpse): boolean
}

export const createLessons = (known: Done = nothingDone()): Lessons => {
  const done: Done = { thumbs: { ...known.thumbs }, keys: { ...known.keys } }
  let last: Glimpse | undefined
  let walked = 0
  let held = 0
  return {
    done,
    see(g) {
      const was = last
      last = g
      if (!g.hands || !g.playing) return false
      if (was?.hands !== g.hands) walked = held = 0 // the phone changed hands
      const mine = done[g.hands]
      let news = false
      if (!mine.walk && g.walking && was?.playing) {
        const step = Math.hypot(g.x - was.x, g.y - was.y)
        if (step < LEAP) walked += step
        if (walked >= A_FEW_STEPS) news = mine.walk = true
      }
      if (!mine.shoot && g.firing) {
        held += since(g.tick, was?.tick)
        const rose = g.cooldown !== undefined && was?.cooldown !== undefined && g.cooldown > was.cooldown
        if (rose || (g.cooldown === undefined && held >= TRIGGER_TICKS)) news = mine.shoot = true
      }
      return news
    },
  }
}

const STORAGE_KEY = 'sporefall.firstSteps'

/** Anything but an honest note of what was done counts as nothing done: one hint
 * too many costs a glance, one too few costs the run. */
export const parseDone = (raw: unknown): Done => {
  const out = nothingDone()
  if (typeof raw !== 'object' || raw === null || (raw as { v?: unknown }).v !== 1) return out
  for (const hands of ['thumbs', 'keys'] as const) {
    const h = (raw as Record<string, unknown>)[hands]
    if (typeof h !== 'object' || h === null) continue
    for (const step of ['walk', 'shoot'] as const) out[hands][step] = (h as Record<string, unknown>)[step] === true
  }
  return out
}

export const loadDone = (): Done => {
  try {
    return parseDone(JSON.parse(shelf()?.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return nothingDone() // no storage, or not ours
  }
}

export const saveDone = (done: Done): void => {
  try {
    shelf()?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, ...done }))
  } catch {
    // Private mode, quota: it will show again next time, that is all.
  }
}
