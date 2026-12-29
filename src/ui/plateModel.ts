// What the others on the sofa have left. Player one's corner says it for player one;
// for a long time player two had to die to find out.
//
// Pure: who, how much health, what gun, what is on it, and what became of them.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { WEAPONS } from '../game/data/items'
import { MODS } from '../game/data/mods'
import type { Entity } from '../game/entity'
import { SPECIAL_NAME } from '../game/player'
import { SIM_RATE } from '../game/types'
import { fallOf, outOfIt, type Fall } from './downedModel'
import { hotbarSlots } from './hotbarModel'
import { createGunMemory } from './gunMemory'
import { foundWords, type Found } from './loadoutModel'

/** Things carried that a plate has room for, before the rest is a number. */
export const MOST_THINGS = 2
/** This much of the bar left, or less, is little: the same as in player one's corner. */
export const LITTLE = 0.35

export interface Life {
  /** Health in whole points, never 0 for somebody on their feet; and as a share of the bar. */
  hp: number
  share: number
  little: boolean
}

export interface Plate extends Life {
  slot: number
  gun: string
  purse: string
  mods: { icon: string; stacks: number }[]
  /** What they can throw or take. A controller goes through these one by one, so the
   * one in the hand is always among them. */
  things: { name: string; qty: number; inHand: boolean }[]
  /** How many more there are. */
  more: number
  /** What became of them, in place of the rest. */
  fall?: Fall
  /** What they have just walked over, for as long as it takes to read. */
  found?: Found
}

/** Health as it is written: nobody stands about with 0. */
export const points = (e: Entity): number => (e.health && e.health.hp > 0 ? Math.max(1, Math.round(e.health.hp)) : 0)
export const shareLeft = (e: Entity): number => (e.health && e.health.max > 0 ? Math.min(1, Math.max(0, e.health.hp) / e.health.max) : 0)
export const lifeOf = (e: Entity): Life => {
  const share = shareLeft(e)
  return { hp: points(e), share, little: share <= LITTLE }
}

const modsOf = (e: Entity): Plate['mods'] => {
  const weapon = e.combat?.weapon
  const { inventory = [], activeSlot = -1 } = e.loadout ?? {}
  const held = inventory[activeSlot]?.itemId === weapon ? inventory[activeSlot] : inventory.find((s) => s.itemId === weapon)
  return (held?.mods ?? []).filter((m) => MODS[m.id] && m.stacks > 0).map((m) => ({ icon: MODS[m.id].icon, stacks: m.stacks }))
}

const thingsOf = (e: Entity): Pick<Plate, 'things' | 'more'> => {
  const all = hotbarSlots(e.loadout?.inventory ?? [], e.loadout?.activeSlot ?? -1).map((s) => ({ name: s.label, qty: s.qty, inHand: s.active }))
  const hand = all.findIndex((t) => t.inHand)
  const shown = all.slice(0, MOST_THINGS)
  if (hand >= MOST_THINGS) shown[MOST_THINGS - 1] = all[hand]
  return { things: shown, more: all.length - shown.length }
}

const plateOf = (view: RenderView, e: Entity): Plate => {
  const { playerId: slot, cash = 0, abilityCooldown: wait = 0 } = e.playerCtl!
  const fall = fallOf(view, e)
  return {
    slot,
    ...lifeOf(e),
    gun: WEAPONS[e.combat?.weapon ?? 'fists']?.name ?? '—',
    purse: `${cash}\u00a0scrip\u00a0· ${SPECIAL_NAME}\u00a0${wait > 0 ? `${Math.ceil(wait / SIM_RATE)}s` : '✓'}`,
    mods: modsOf(e),
    ...thingsOf(e),
    ...(fall && { fall }),
  }
}

/** How long a find stands on the plate. */
export const FOUND_TICKS = 2.8 * SIM_RATE

export interface Plates {
  /** Everybody else on this screen (`view.sofa`), by slot. */
  of(view: RenderView): Plate[]
}

/** The dead leave the world, plate and all, unless somebody remembers them: `of` is
 * asked every frame. One who has only just joined and has no body yet is nobody yet. */
export const createPlateReader = (): Plates => {
  let run = NaN
  const met = new Set<number>()
  const finds = new Map<number, Found & { until: number }>()
  const readEvents = createEventReader()
  const guns = createGunMemory()
  let read = -1
  const hear = (view: RenderView): void => {
    guns.look(view)
    const news = readEvents(view)
    // With no log the same tick's events are there on every frame.
    if (!view.eventLog && view.tick === read) return
    read = view.tick
    for (const ev of news) {
      if (ev.type !== 'modPickup' && ev.type !== 'draftPick') continue
      const who = view.entities.find((e) => e.id === ev.byId)
      const gun = who && !ev.maxed ? guns.before(who, ev.modId) : undefined
      if (who?.playerCtl && ev.type === 'modPickup') finds.set(who.playerCtl.playerId, { ...foundWords(who, ev.modId, ev.maxed, gun), until: view.tick + FOUND_TICKS })
    }
  }
  return {
    of(view) {
      if (view.runEpoch !== run) {
        run = view.runEpoch
        met.clear()
        finds.clear()
      }
      hear(view)
      if (view.gameOver) return []
      return [...(view.sofa ?? [])]
        .sort((a, b) => a - b)
        .flatMap((slot): Plate[] => {
          const e = view.entities.find((o) => o.playerCtl?.playerId === slot)
          if (e) met.add(slot)
          else if (!met.has(slot)) return []
          const find = finds.get(slot)
          if (find && view.tick >= find.until) finds.delete(slot)
          else if (e && find) return [{ ...plateOf(view, e), found: find }]
          return [e ? plateOf(view, e) : { slot, hp: 0, share: 0, little: true, gun: '', purse: '', mods: [], things: [], more: 0, fall: outOfIt(slot, view.out) }]
        })
    },
  }
}
