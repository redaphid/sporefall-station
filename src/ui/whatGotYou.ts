// What got you: the last full bar of health a fallen player lost, and who took
// it. The blow that lands last is rarely the one that did it, so this counts
// back from the fall instead of naming the last face in the room.
//
// A pure reader of the frame's events (game/systems/blame.ts writes the names on
// them); whatGotYouPanel.ts draws it.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import type { Blame, EntityId } from '../game/types'

/** One dealer's share of the bar. */
export interface Culprit {
  /** An archetype, or a status that hurts by itself (data/elements.ts). Absent:
   * whoever fired was gone before it landed, or the host is too old to say. */
  by?: string
  byPlayer?: EntityId
  /** Whole hp it took. */
  hp: number
  /** It dealt the blow that put you down. */
  last: boolean
}

type FallView = Pick<RenderView, 'self' | 'tick' | 'runEpoch' | 'events' | 'eventLog'>

type Blow = Blame & { hp: number }

const sameDealer = (a: Blame, b: Blame): boolean => a.by === b.by && a.byPlayer === b.byPlayer

/** The newest `max` hp of `blows` (oldest first), by dealer, worst first. */
export const lastBar = (blows: readonly Blow[], max: number): Culprit[] => {
  const culprits: Culprit[] = []
  let room = max
  for (const blow of [...blows].reverse()) {
    const hp = Math.min(blow.hp, room)
    if (hp <= 0) continue
    room -= hp
    const known = culprits.find((c) => sameDealer(c, blow))
    if (known) known.hp += hp
    else culprits.push({ by: blow.by, byPlayer: blow.byPlayer, hp, last: culprits.length === 0 })
  }
  return culprits.sort((a, b) => b.hp - a.hp)
}

/** Call once a frame, standing or not: it can only count blows it has seen.
 * Holds the local player's last fall until they are back on their feet. A guest
 * can hear of it a moment before the body on their screen goes down. */
export const createFallReader = (): ((view: FallView) => readonly Culprit[] | undefined) => {
  const read = createEventReader()
  let blows: Blow[] = []
  let fall: Culprit[] | undefined
  let was = { epoch: NaN, tick: -1, id: NaN, max: 0, down: false }
  return (view) => {
    const { self, tick, runEpoch } = view
    // With no log the newest tick's events come again every frame.
    const events = view.eventLog || tick !== was.tick ? read(view) : []
    // Another run, another body, or a rewind: those blows never happened.
    if (runEpoch !== was.epoch || (self && self.id !== was.id) || tick < was.tick) {
      blows = []
      fall = undefined
    }
    // The dead leave the world, and a guest has no body for a moment on a new
    // floor. Either way it is still them.
    const { id, max, down } = self ? { id: self.id, max: self.health?.max ?? was.max, down: !!self.dead || !!self.playerCtl?.downed } : was
    if (was.down && !down) fall = undefined
    was = { epoch: runEpoch, tick, id, max, down }
    for (const ev of events) {
      if ((ev.type === 'hit' || ev.type === 'shock') && ev.targetId === id) {
        const hp = ev.took ?? ev.amount ?? 0
        if (hp > 0) blows.push({ by: ev.by, byPlayer: ev.byPlayer, hp })
      } else if (ev.type === 'death' && ev.entityId === id) {
        fall = lastBar(blows, max)
        blows = []
      }
    }
    // Older than a full bar can never matter again.
    let kept = 0
    let from = blows.length
    while (from > 0 && kept < max) kept += blows[--from].hp
    blows = blows.slice(from)
    return fall
  }
}
