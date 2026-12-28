// The line under YOU'RE DOWN and YOU DIED: what happens next, and what it costs.
// Who can still come for you is the whole of it. Pure text for screens.ts, by the
// rules in game/systems/interaction.ts (bleedAndRevive) and combat.kill.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { itemClass } from '../game/data/items'
import { PLAYER_START_WEAPON } from '../game/player'
import { INTERACT_RANGE } from '../game/systems/interaction'
import { SIM_RATE } from '../game/types'
import { playerLabel } from '../render/playerIdentity'

type DownView = Pick<RenderView, 'mode' | 'self' | 'entities' | 'gone'>

const upright = (e: Entity): boolean => !e.playerCtl!.downed
const inReach = (e: Entity, of: Entity): boolean => Math.hypot(e.pos.x - of.pos.x, e.pos.y - of.pos.y) < INTERACT_RANGE
export const seconds = (bleedTicks: number): string => `${Math.ceil(bleedTicks / SIM_RATE)}s`

/** How long, if anybody has said. A guest counts by itself between two words from
 * the host, so its count can be through before the host's is. */
const when = (left: number | undefined): string => (left === undefined || !Number.isFinite(left) ? '' : left > 0 ? ` in ${seconds(left)}` : ' soon')

const isDown = (e: Entity | null | undefined): boolean => !!e && !e.dead && !!e.playerCtl?.downed

/** Down, and going to be on their feet again whatever anybody does: the clock ends in
 * that only while everybody else is upright (interaction.canSelfRecover). The dead are
 * out of the world by the next tick, and stand in nobody's way. */
export const getsUp = ({ self, entities, gameOver }: Pick<RenderView, 'self' | 'entities' | 'gameOver'>): boolean =>
  !gameOver && isDown(self) && entities.every((e) => !e.playerCtl || e.id === self!.id || e.dead || upright(e))

/** What getting up will take from them: everything but the starting gun and the keys
 * (interaction.recover). By name, and only what there is. */
const lossOf = (self: Entity): string => {
  const things = self.loadout?.inventory ?? []
  const some = (is: (id: string) => boolean): boolean => things.some((s) => is(s.itemId))
  const guns = some((id) => ['ranged', 'melee'].includes(itemClass(id)) && id !== PLAYER_START_WEAPON)
  const grenades = some((id) => itemClass(id) === 'throwable')
  const lost = [
    guns && grenades ? 'weapons' : guns ? 'guns' : grenades && 'grenades',
    things.some((s) => s.mods?.length) && 'mods',
    self.playerCtl!.cash > 0 && 'scrip',
  ].filter((what) => what !== false)
  const last = lost.pop()
  return last ? `, minus ${lost.length ? `${lost.join(', ')} and ${last}` : last}` : ''
}

/** What to tell a player who is down or dead, or undefined on their feet. `left`:
 * the ticks they have, if this device knows them. */
export const downedText = ({ mode, self, entities, gone }: DownView, left: number | undefined): string | undefined => {
  // The dead leave the world and stay out of it, floor after floor. No word on
  // the rest of the run: someone who leaves and joins again is a new character.
  if (self?.dead) return 'Nobody can revive you now. Your team plays on'
  const downed = self?.playerCtl?.downed
  if (!self || !downed) return undefined
  const team = entities.filter((e) => e.playerCtl && e.id !== self.id)
  const wait = when(left)
  const cost = mode === 'casual' ? '' : lossOf(self)
  if (team.some((e) => upright(e) && inReach(e, self))) return `A teammate is getting you up${cost}`
  // Somebody who said goodbye still has a body here, and the rules below go by bodies.
  // But no one should lie there waiting for it to come.
  const coming = team.some((e) => upright(e) && !gone?.includes(e.playerCtl!.playerId))
  // Two down at once and nobody gets up alone: the clock ends in death.
  const doomed = !team.every(upright)
  if (!coming) return doomed ? `Nobody is left to reach you. You die for good${wait || ' soon'}` : `You'll get up on your own${wait}${cost}`
  if (doomed) return `A teammate must reach you${wait || ' in time'}, or you die for good`
  return `A teammate can get you up, or you'll get up${wait || ' in time'}${cost}`
}

/** What a fall is while friends on the same screen play on: a line in the corner. */
export interface Fall {
  head: string
  /** Who can do something about it, or is already at it. */
  tail: string
}

const oneOf = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)

export const outForGood = (slot: number): Fall => ({ head: `${playerLabel(slot)} is out for good`, tail: '' })

/** Said to everybody on the sofa, so by name: "you" would be any of them. */
export const fallOf = ({ entities }: Pick<RenderView, 'entities'>, who: Entity): Fall | undefined => {
  const name = playerLabel(who.playerCtl!.playerId)
  if (who.dead) return outForGood(who.playerCtl!.playerId)
  const downed = who.playerCtl!.downed
  if (!downed) return undefined
  const team = entities.filter((e) => e.playerCtl && !e.dead && e.id !== who.id)
  const up = team.filter(upright).sort((a, b) => a.playerCtl!.playerId - b.playerCtl!.playerId)
  const names = (them: readonly Entity[]): string[] => them.map((e) => playerLabel(e.playerCtl!.playerId))
  const helper = up.find((e) => inReach(e, who))
  if (helper) return { head: `${name} is down`, tail: `${names([helper])[0]} is getting them up` }
  const left = seconds(downed.bleedTicks)
  // Two down at once, and the clock ends in death.
  if (up.length < team.length) return { head: `${name} dies in ${left}`, tail: up.length ? `${oneOf(names(up))} must get to them` : '' }
  return { head: `${name} is back up in ${left}`, tail: up.length ? `Sooner, if ${oneOf(names(up))} gets to them` : '' }
}
