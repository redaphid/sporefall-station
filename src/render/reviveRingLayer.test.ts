// The cheer when somebody stands up: heard once, and only on their own storey.

import { expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { spawnPlayer } from '../game/player'
import { applyDamage } from '../game/systems/combat'
import { REVIVE_TICKS } from '../game/systems/interaction'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { ReviveRingLayer } from './reviveRingLayer'

/** How often the layer cheers while a friend is hauled up and dusted off. */
const cheers = (onStorey: () => boolean): number => {
  const w = worldFromRows(walledRoom(16, 10), { mode: 'casual', hostile: false })
  const fallen = spawnPlayer(w, 0, 6, 5)
  spawnPlayer(w, 1, 7, 5)
  const layer = new ReviveRingLayer()
  const frame = (alpha: number): boolean =>
    layer.update({ entities: w.entities, events: w.events, tick: w.tick, runEpoch: 1, level: w.level, floor: 1, missionText: '', missionComplete: false, gameOver: false } satisfies RenderView, alpha, onStorey)
  fallen.health!.iframes = 0
  applyDamage(w, fallen, 10_000, 6, 5, 0, -1)
  let n = 0
  for (let t = 0; t < REVIVE_TICKS + 40; t++) {
    runTicks(w, new Map(), 1)
    for (const alpha of [0, 0.5]) if (frame(alpha)) n++
  }
  expect(fallen.playerCtl!.downed).toBeUndefined()
  return n
}

it('one rescue, one cheer, however many frames it is drawn for', () => expect(cheers(() => true)).toBe(1))
it('a rescue two decks up is somebody else’s good news', () => expect(cheers(() => false)).toBe(0))
