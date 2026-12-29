// Which boss waits in the mission room.

import type { Entity } from '../entity'
import { spawnNpc } from '../populate'
import type { World } from '../world'

/** The Echo's hp, as a share of the Alpha's. Its brood is smaller, but part of what you do
 * is lost on it: with this the two cost a player the same (80 duels, four ways to play, alone and with two). */
export const ECHO_HP = 0.84

/** The Echo (systems/echo.ts): the Alpha's archetype with one field more, so a guest on an
 * older build fights an Alpha that has gone strangely tough. */
export const spawnEcho = (w: World, x: number, y: number): Entity => {
  const e = spawnNpc(w, 'boss', x, y)
  e.echo = {}
  e.ai!.behavior = 'echo'
  const hp = Math.round(e.health!.max * ECHO_HP)
  e.health = { hp, max: hp, iframes: 0 }
  return e
}

/** How many of the bosses after a run's first are an Echo. */
export const ECHO_CHANCE = 0.25

/** The run's session calls this at the start of a new run: from here on its bosses are
 * counted. A save, tape or link from before keeps the ones it was made with. */
export const startBosses = (w: World): void => {
  if (w.tick === 0) w.bosses = 0
}

/** This floor's boss. The first one a run meets is always the Alpha. A stream of its own:
 * no other dice in the station hear of it. */
export const spawnMissionBoss = (w: World, x: number, y: number): Entity =>
  w.bosses && w.baseRng.fork(`boss:${w.floor}`).chance(ECHO_CHANCE) ? spawnEcho(w, x, y) : spawnNpc(w, 'boss', x, y)

export const bossName = (e: Entity): string => (e.echo ? 'Echo' : 'Mireclaw Alpha')
